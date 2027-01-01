import React, { useState, useEffect } from 'react';
import API from './config';
import { useSharedData } from './DataContext';
import { useAcademicPeriod } from './AcademicPeriodContext';
import { useMobileExperience } from './utils/mobileApp';
import { downloadBlob } from './utils/exportUtils';
import { useToast } from './Toast';
import './AcademicYearManagementPage.css'; // Optional styling

const AcademicYearManagementPage = () => {
  const isMobile = useMobileExperience();
  const [years, setYears] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  
  const [showAddForm, setShowAddForm] = useState(false);
  const [newYear, setNewYear] = useState({ name: '', startDate: '', endDate: '' });
  
  const [editingId, setEditingId] = useState(null);
  const [editYear, setEditYear] = useState({ name: '', startDate: '', endDate: '' });
  
  const { academicYears, setAcademicYears } = useSharedData();
  const { fetchAcademicYears } = useAcademicPeriod();
  const { showToast } = useToast();
  const [actionBusy, setActionBusy] = useState(false);

  const formatDateSafe = (val) => {
    if (!val) return '—';
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString();
  };
  
  const fetchYears = async () => {
    try {
      const token = localStorage.getItem('wlm_token');
      const res = await fetch(`${API}/deva/academic-years`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const json = await res.json();
      if (json.success) {
        setYears(json.data);
        setAcademicYears(json.data);
        if (fetchAcademicYears) fetchAcademicYears();
        window.dispatchEvent(new CustomEvent('wlm:academic_period_reload'));
      } else {
        setError(json.message || 'Failed to fetch academic years');
      }
    } catch (err) {
      setError('An error occurred while fetching');
    } finally {
      setLoading(false);
    }
  };
  
  useEffect(() => {
    fetchYears();
  }, []);
  
  const handleAdd = async (e) => {
    e.preventDefault();
    try {
      const token = localStorage.getItem('wlm_token');
      const res = await fetch(`${API}/deva/academic-years`, {
        method: 'POST',
        headers: { 
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(newYear)
      });
      const json = await res.json();
      if (json.success) {
        setNewYear({ name: '', startDate: '', endDate: '' });
        setShowAddForm(false);
        fetchYears();
      } else {
        alert(json.message || 'Failed to add academic year');
      }
    } catch (err) {
      alert('An error occurred');
    }
  };
  
  const handleSetCurrent = async (id) => {
    try {
      const token = localStorage.getItem('wlm_token');
      const res = await fetch(`${API}/deva/academic-years/${id}/status`, {
        method: 'PUT',
        headers: { 
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ isCurrent: true })
      });
      const json = await res.json();
      if (json.success) {
        fetchYears();
      } else {
        alert(json.message || 'Failed to update academic year status');
      }
    } catch (err) {
      alert('An error occurred');
    }
  };

  const handleEdit = (year) => {
    setEditingId(year._id);
    setEditYear({ 
      name: year.name, 
      startDate: year.startDate ? year.startDate.split('T')[0] : '', 
      endDate: year.endDate ? year.endDate.split('T')[0] : '' 
    });
  };

  const handleUpdate = async (e) => {
    e.preventDefault();
    if (editYear.startDate && editYear.endDate && new Date(editYear.endDate) < new Date(editYear.startDate)) {
      showToast.error('End date cannot be earlier than start date.');
      return;
    }
    try {
      const token = localStorage.getItem('wlm_token');
      const res = await fetch(`${API}/deva/academic-years/${editingId}`, {
        method: 'PUT',
        headers: { 
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(editYear)
      });
      const json = await res.json();
      if (json.success) {
        setEditingId(null);
        fetchYears();
        showToast.success('Academic year updated.');
      } else {
        showToast.error(json.message || 'Failed to update academic year');
      }
    } catch (err) {
      showToast.error('An error occurred while updating academic year');
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Are you sure you want to delete this academic year?')) return;
    try {
      const token = localStorage.getItem('wlm_token');
      const res = await fetch(`${API}/deva/academic-years/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      });
      const json = await res.json();
      if (json.success) {
        fetchYears();
        showToast.success('Academic year deleted.');
      } else {
        showToast.error(json.message || 'Failed to delete academic year');
      }
    } catch (err) {
      showToast.error('An error occurred while deleting academic year');
    }
  };

  const handleToggleYearArchive = async (year) => {
    const nextStatus = year.status === 'ARCHIVED' ? 'ACTIVE' : 'ARCHIVED';
    const verb = nextStatus === 'ARCHIVED' ? 'Archive' : 'Restore';
    if (!window.confirm(`${verb} academic year ${year.name}? ${nextStatus === 'ARCHIVED' ? 'Archived years become read-only.' : ''}`)) return;
    setActionBusy(true);
    try {
      const token = localStorage.getItem('wlm_token');
      const res = await fetch(`${API}/deva/academic-years/${year._id}/status`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      const json = await res.json();
      if (res.ok && json.success) {
        showToast.success(`Academic year ${year.name} is now ${nextStatus}.`);
        fetchYears();
      } else {
        showToast.error(json?.message || `Failed to ${verb.toLowerCase()} year.`);
      }
    } catch {
      showToast.error('Network error updating academic year status.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleToggleSemesterLock = async (year, sem) => {
    const nextStatus = sem.status === 'CLOSED' ? 'ACTIVE' : 'CLOSED';
    const label = nextStatus === 'CLOSED' ? 'Lock' : 'Unlock';
    if (!window.confirm(`${label} ${year.name} ${sem.semesterType} semester? ${nextStatus === 'CLOSED' ? 'Locked semesters cannot be modified until unlocked.' : ''}`)) return;
    setActionBusy(true);
    try {
      const token = localStorage.getItem('wlm_token');
      const res = await fetch(`${API}/deva/academic-years/${year._id}/semesters/${sem.semesterType}`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      const json = await res.json();
      if (res.ok && json.success) {
        showToast.success(`${year.name} ${sem.semesterType} semester is now ${nextStatus}.`);
        fetchYears();
      } else {
        showToast.error(json?.message || `Failed to ${label.toLowerCase()} semester.`);
      }
    } catch {
      showToast.error('Network error updating semester lock.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleCreateSnapshot = async (yearName, semesterType) => {
    setActionBusy(true);
    try {
      const token = localStorage.getItem('wlm_token');
      const res = await fetch(`${API}/deva/snapshots`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ academicYear: yearName, semester: semesterType }),
      });
      const json = await res.json();
      if (res.ok && json.success) {
        const s = json.data?.stats || {};
        showToast.success(`Snapshot saved for ${yearName} ${semesterType} (${s.workloadCount ?? 0} workloads, ${s.allocationCount ?? 0} allocations).`);
      } else {
        showToast.error(json?.message || 'Failed to save snapshot.');
      }
    } catch {
      showToast.error('Network error creating snapshot.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleDownloadBackup = async (academicYear = 'All') => {
    setActionBusy(true);
    try {
      const token = localStorage.getItem('wlm_token');
      const params = new URLSearchParams();
      params.set('academicYear', academicYear && academicYear !== 'All' ? academicYear : 'All');
      params.set('semester', 'All');
      const res = await fetch(`${API}/deva/snapshots/backup/download?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('Failed to generate backup file.');
      const blob = await res.blob();
      const suffix = String(academicYear || 'all').replace(/[^a-zA-Z0-9_-]/g, '_');
      await downloadBlob(blob, `fwms-backup-${suffix}.json`);
      showToast.success('Backup JSON downloaded.');
    } catch (err) {
      showToast.error(err?.message || 'Backup export failed.');
    } finally {
      setActionBusy(false);
    }
  };
  
  if (loading) return <div style={{ padding: '20px' }}>Loading...</div>;
  if (error) return <div style={{ padding: '20px', color: 'red' }}>{error}</div>;

  return (
    <div className="card" style={{ padding: 'clamp(14px, 2.5vw, 22px)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '20px' }}>
        <h2 style={{ color: '#000000', margin: 0 }}>Academic Year Management</h2>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-outline" disabled={actionBusy} onClick={() => handleDownloadBackup('All')}>
            ⬇ Full Backup JSON
          </button>
          <button className="btn btn-primary" onClick={() => setShowAddForm(!showAddForm)}>
            {showAddForm ? 'Cancel' : '+ Add New Year'}
          </button>
        </div>
      </div>
      
      {showAddForm && (
        <form onSubmit={handleAdd} style={{ marginBottom: '20px', padding: '15px', background: '#f8fafc', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
          <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 180px', minWidth: 0 }}>
              <label style={{ display: 'block', fontSize: '12px', marginBottom: '4px', color: '#64748b' }}>Name (e.g. 2027-2028)</label>
              <input type="text" className="form-input" required value={newYear.name} onChange={e => setNewYear({...newYear, name: e.target.value})} placeholder="YYYY-YYYY" style={{ width: '100%' }} />
            </div>
            <div style={{ flex: '1 1 150px', minWidth: 0 }}>
              <label style={{ display: 'block', fontSize: '12px', marginBottom: '4px', color: '#64748b' }}>Start Date</label>
              <input type="date" className="form-input" required value={newYear.startDate} onChange={e => setNewYear({...newYear, startDate: e.target.value})} style={{ width: '100%' }} />
            </div>
            <div style={{ flex: '1 1 150px', minWidth: 0 }}>
              <label style={{ display: 'block', fontSize: '12px', marginBottom: '4px', color: '#64748b' }}>End Date</label>
              <input type="date" className="form-input" required value={newYear.endDate} onChange={e => setNewYear({...newYear, endDate: e.target.value})} style={{ width: '100%' }} />
            </div>
            <button type="submit" className="btn btn-success">Save</button>
          </div>
        </form>
      )}
      
      {isMobile ? (
        <div className="nm-card-list">
          {years.length === 0 ? (
            <div className="nm-card" style={{ textAlign: 'center', color: '#64748b', padding: '24px' }}>
              No academic years found.
            </div>
          ) : years.map(y => editingId === y._id ? (
            <div key={`edit-${y._id}`} className="nm-card">
              <form onSubmit={handleUpdate} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', marginBottom: '4px', color: '#64748b' }}>Name</label>
                  <input type="text" className="form-input" required value={editYear.name} onChange={e => setEditYear({...editYear, name: e.target.value})} style={{ width: '100%' }} />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', marginBottom: '4px', color: '#64748b' }}>Start Date</label>
                  <input type="date" className="form-input" required value={editYear.startDate} onChange={e => setEditYear({...editYear, startDate: e.target.value})} style={{ width: '100%' }} />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', marginBottom: '4px', color: '#64748b' }}>End Date</label>
                  <input type="date" className="form-input" required value={editYear.endDate} onChange={e => setEditYear({...editYear, endDate: e.target.value})} style={{ width: '100%' }} />
                </div>
                <div className="nm-card-actions">
                  <button type="submit" className="nm-action-btn nm-action-primary">Save</button>
                  <button type="button" className="nm-action-btn nm-action-edit" onClick={() => setEditingId(null)}>Cancel</button>
                </div>
              </form>
            </div>
          ) : (
            <div key={y._id} className="nm-card">
              <div className="nm-card-head">
                <div className="nm-card-title-wrap">
                  <h4 className="nm-card-title">{y.name}</h4>
                  <div className="nm-card-sub">
                    <span>{formatDateSafe(y.startDate)} – {formatDateSafe(y.endDate)}</span>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                  {y.isCurrent && <span className="nm-badge nm-badge-green">CURRENT</span>}
                  <span className="nm-badge nm-badge-indigo">{y.status}</span>
                </div>
              </div>
              {y.semesters?.length > 0 && (
                <div className="nm-card-meta-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: '6px' }}>
                  {y.semesters.map(s => (
                    <div key={s._id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '6px' }}>
                      <span className="nm-badge nm-badge-slate">
                        {s.semesterType} [{s.status || 'NOT_STARTED'}]: Form {s.formEnabled ? 'ON' : 'OFF'} · Edit {s.editEnabled ? 'ON' : 'OFF'}
                      </span>
                      <div style={{ display: 'flex', gap: '4px' }}>
                        <button type="button" className="nm-action-btn" disabled={actionBusy} onClick={() => handleToggleSemesterLock(y, s)}>
                          {s.status === 'CLOSED' ? '🔓 Unlock' : '🔒 Lock'}
                        </button>
                        <button type="button" className="nm-action-btn" disabled={actionBusy} onClick={() => handleCreateSnapshot(y.name, s.semesterType)}>
                          📸 Snapshot
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <div className="nm-card-actions">
                {!y.isCurrent && y.status !== 'ARCHIVED' && (
                  <button type="button" className="nm-action-btn nm-action-primary" disabled={actionBusy} onClick={() => handleSetCurrent(y._id)}>
                    Set Current
                  </button>
                )}
                {!y.isCurrent && (
                  <button type="button" className="nm-action-btn" disabled={actionBusy} onClick={() => handleToggleYearArchive(y)}>
                    {y.status === 'ARCHIVED' ? '♻ Restore' : '📦 Archive'}
                  </button>
                )}
                <button type="button" className="nm-action-btn" disabled={actionBusy} onClick={() => handleDownloadBackup(y.name)}>
                  ⬇ Backup
                </button>
                <button type="button" className="nm-action-btn nm-action-edit" onClick={() => handleEdit(y)}>✎ Edit</button>
                {!y.isCurrent && (
                  <button type="button" className="nm-action-btn nm-action-delete" onClick={() => handleDelete(y._id)}>✕ Delete</button>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : (
      <div className="table-container">
        <table className="data-table">
          <thead>
            <tr>
              <th>Year Name</th>
              <th>Status</th>
              <th>Semesters</th>
              <th>Start Date</th>
              <th>End Date</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {years.map(y => editingId === y._id ? (
              <tr key={`edit-${y._id}`}>
                <td colSpan="6" style={{ padding: '15px', background: '#f8fafc' }}>
                  <form onSubmit={handleUpdate} style={{ display: 'flex', gap: '10px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
                    <div style={{ flex: '1 1 160px', minWidth: 0 }}>
                      <label style={{ display: 'block', fontSize: '12px', marginBottom: '4px', color: '#64748b' }}>Name</label>
                      <input type="text" className="form-input" required value={editYear.name} onChange={e => setEditYear({...editYear, name: e.target.value})} style={{ width: '100%' }} />
                    </div>
                    <div style={{ flex: '1 1 140px', minWidth: 0 }}>
                      <label style={{ display: 'block', fontSize: '12px', marginBottom: '4px', color: '#64748b' }}>Start Date</label>
                      <input type="date" className="form-input" required value={editYear.startDate} onChange={e => setEditYear({...editYear, startDate: e.target.value})} style={{ width: '100%' }} />
                    </div>
                    <div style={{ flex: '1 1 140px', minWidth: 0 }}>
                      <label style={{ display: 'block', fontSize: '12px', marginBottom: '4px', color: '#64748b' }}>End Date</label>
                      <input type="date" className="form-input" required value={editYear.endDate} onChange={e => setEditYear({...editYear, endDate: e.target.value})} style={{ width: '100%' }} />
                    </div>
                    <button type="submit" className="btn btn-success">Save</button>
                    <button type="button" className="btn btn-outline" onClick={() => setEditingId(null)}>Cancel</button>
                  </form>
                </td>
              </tr>
            ) : (
              <tr key={y._id}>
                <td style={{ fontWeight: '500', color: '#000000' }}>{y.name} {y.isCurrent && <span style={{ background: '#10b981', color: '#fff', padding: '2px 6px', borderRadius: '4px', fontSize: '12px', marginLeft: '8px' }}>CURRENT</span>}</td>
                <td><span className={`status-badge status-${y.status.toLowerCase()}`}>{y.status}</span></td>
                <td>
                  <div style={{ display: 'flex', gap: '4px', flexDirection: 'column' }}>
                    {y.semesters?.map(s => (
                      <div key={s._id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px', fontSize: '12px', background: '#f1f5f9', color: '#000000', padding: '4px 6px', borderRadius: '4px', border: '1px solid #e2e8f0' }}>
                        <span>{s.semesterType} [{s.status || 'NOT_STARTED'}] (Form: {s.formEnabled ? 'ON' : 'OFF'}, Edit: {s.editEnabled ? 'ON' : 'OFF'})</span>
                        <span style={{ display: 'inline-flex', gap: '4px' }}>
                          <button type="button" className="btn btn-sm btn-outline" disabled={actionBusy} style={{ padding: '2px 6px', fontSize: '11px' }} onClick={() => handleToggleSemesterLock(y, s)}>
                            {s.status === 'CLOSED' ? 'Unlock' : 'Lock'}
                          </button>
                          <button type="button" className="btn btn-sm btn-outline" disabled={actionBusy} style={{ padding: '2px 6px', fontSize: '11px' }} onClick={() => handleCreateSnapshot(y.name, s.semesterType)}>
                            Snapshot
                          </button>
                        </span>
                      </div>
                    ))}
                  </div>
                </td>
                <td style={{ color: '#475569' }}>{formatDateSafe(y.startDate)}</td>
                <td style={{ color: '#475569' }}>{formatDateSafe(y.endDate)}</td>
                <td>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                    {!y.isCurrent && y.status !== 'ARCHIVED' && (
                      <button className="btn btn-sm btn-outline" disabled={actionBusy} onClick={() => handleSetCurrent(y._id)}>
                        Set Current
                      </button>
                    )}
                    {!y.isCurrent && (
                      <button className="btn btn-sm btn-outline" disabled={actionBusy} onClick={() => handleToggleYearArchive(y)}>
                        {y.status === 'ARCHIVED' ? 'Restore' : 'Archive'}
                      </button>
                    )}
                    <button className="btn btn-sm btn-outline" disabled={actionBusy} onClick={() => handleDownloadBackup(y.name)}>
                      Backup
                    </button>
                    <button className="btn btn-sm" style={{ background: '#3b82f6', color: '#fff', padding: '4px 8px' }} onClick={() => handleEdit(y)}>Edit</button>
                    {!y.isCurrent && (
                      <button className="btn btn-sm" style={{ background: '#ef4444', color: '#fff', padding: '4px 8px' }} onClick={() => handleDelete(y._id)}>Delete</button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {years.length === 0 && (
              <tr>
                <td colSpan="6" style={{ textAlign: 'center', padding: '20px' }}>No academic years found.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      )}
    </div>
  );
};

export default AcademicYearManagementPage;
