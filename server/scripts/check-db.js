'use strict';

/**
 * scripts/check-db.js
 *
 * Fast read-only connectivity diagnostic for production Linux/Windows hosts.
 * Tests DNS SRV/A resolution, outbound TCP port 27017 reachability, TLS handshake,
 * and MongoDB Atlas auth without modifying any data.
 */

require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const dns = require('dns');
const net = require('net');
const tls = require('tls');
const mongoose = require('mongoose');

const testTcp = (host, port, timeoutMs = 5000) =>
  new Promise((resolve) => {
    const start = Date.now();
    const sock = net.createConnection({ host, port, family: 4 });
    sock.setTimeout(timeoutMs);
    sock.on('connect', () => {
      sock.destroy();
      resolve({ ok: true, ms: Date.now() - start });
    });
    sock.on('timeout', () => {
      sock.destroy();
      resolve({ ok: false, error: `TCP timeout after ${timeoutMs}ms` });
    });
    sock.on('error', (err) => {
      sock.destroy();
      resolve({ ok: false, error: err.message });
    });
  });

const testTls = (host, port, timeoutMs = 6000) =>
  new Promise((resolve) => {
    const start = Date.now();
    const sock = tls.connect({ host, port, servername: host, family: 4, timeout: timeoutMs }, () => {
      const proto = sock.getProtocol?.() || 'TLS';
      sock.destroy();
      resolve({ ok: true, ms: Date.now() - start, proto });
    });
    sock.on('timeout', () => {
      sock.destroy();
      resolve({ ok: false, error: `TLS secureConnect timeout after ${timeoutMs}ms` });
    });
    sock.on('error', (err) => {
      sock.destroy();
      resolve({ ok: false, error: err.message });
    });
  });

(async () => {
  const uri = process.env.MONGO_URI || '';
  if (!uri) {
    console.error('❌ MONGO_URI is not set.');
    process.exit(1);
  }

  let hostname = '';
  const isSrv = uri.startsWith('mongodb+srv://');
  const hostMatch = uri.match(/^mongodb(?:\+srv)?:\/\/(?:[^@]+@)?([^/?,]+)/i);
  if (hostMatch && hostMatch[1]) {
    hostname = hostMatch[1].split(':')[0].trim();
  }
  if (!hostname) {
    console.error('❌ Could not parse MongoDB host from MONGO_URI.');
    process.exit(1);
  }

  console.log(`ℹ️  Checking MongoDB host: ${hostname} (${isSrv ? 'SRV' : 'Direct'})`);

  let targetHost = hostname;
  let targetPort = 27017;

  if (isSrv) {
    try {
      const srv = await dns.promises.resolveSrv(`_mongodb._tcp.${hostname}`);
      console.log(`✅ DNS SRV resolved ${srv.length} shard(s): ${srv.map(s => `${s.name}:${s.port}`).join(', ')}`);
      if (srv[0]) {
        targetHost = srv[0].name;
        targetPort = srv[0].port || 27017;
      }
    } catch (err) {
      console.error(`❌ DNS SRV lookup failed (${err.code || err.message}). Switching resolver to 8.8.8.8/1.1.1.1...`);
      dns.setServers(['8.8.8.8', '1.1.1.1']);
      try {
        const srvRetry = await dns.promises.resolveSrv(`_mongodb._tcp.${hostname}`);
        console.log(`✅ DNS SRV resolved via public DNS: ${srvRetry.map(s => `${s.name}:${s.port}`).join(', ')}`);
        if (srvRetry[0]) {
          targetHost = srvRetry[0].name;
          targetPort = srvRetry[0].port || 27017;
        }
      } catch (err2) {
        console.error(`❌ DNS still blocked on host (${err2.message}). Fix host /etc/resolv.conf or firewall UDP/TCP 53.`);
        process.exit(1);
      }
    }
  }

  const tcp = await testTcp(targetHost, targetPort);
  if (!tcp.ok) {
    console.error(`❌ Outbound TCP ${targetHost}:${targetPort} FAILED: ${tcp.error}`);
    console.error('   Fix: Open outbound TCP port 27017 on host/campus firewall (iptables/ufw/campus gateway).');
    process.exit(1);
  }
  console.log(`✅ Outbound TCP ${targetHost}:${targetPort} reachable (${tcp.ms}ms)`);

  const tlsRes = await testTls(targetHost, targetPort);
  if (!tlsRes.ok) {
    console.error(`❌ TLS handshake FAILED: ${tlsRes.error}`);
    console.error('   Fix: Ensure server public IP is active in MongoDB Atlas -> Network Access IP Access List.');
    process.exit(1);
  }
  console.log(`✅ TLS handshake succeeded (${tlsRes.proto}, ${tlsRes.ms}ms)`);

  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 10000,
    connectTimeoutMS: 10000,
    family: 4,
    autoSelectFamily: false,
  });
  console.log('✅ Mongoose authenticated and connected cleanly!');
  await mongoose.disconnect();
  process.exit(0);
})().catch((err) => {
  console.error(`❌ MongoDB connection failed: ${err.message}`);
  process.exit(1);
});
