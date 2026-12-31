import React, { useState, useEffect } from 'react';
import { exportAsCSV, exportAsExcel } from '../utils/exportUtils';
import API from '../config';
import { authJsonHeaders } from '../utils/apiFetchAll';
import { useToast } from '../Toast';
import { FieldError } from './FieldError';
import { MESSAGES, formatApiError } from '../utils/messages';
import { useMobileExperience } from '../utils/mobileApp';
import { isTaCategory, hasMainFacultyAccess } from '../utils/designationHelpers';
import './DesignationManagementModal.css';

const DesignationManagementModal = ({ onClose, onUpdated, isStandalone }) => {
  const isMobile = useMobileExperience();
  const { showToast } = useToast();
  const [designations, setDesignations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [name, setName] = useState('');
  const [order, setOrder] = useState('');
  const [category, setCategory] = useState('FACULTY');
  const [allowMainFaculty, setAllowMainFaculty] = useState(false);
  const [isEnabled, setIsEnabled] = useState(true);
  const [editId, setEditId] = useState(null);
  const [nameError, setNameError] = useState('');
  const [togglingId, setTogglingId] = useState(null);

  useEffect(() => {
    fetchDesignations();
  }, []);

  const handleExport = (format) => {
    if (!designations || designations.length === 0) {
      showToast.warning('No designations available to export.');
      return;
    }

    const columns = [
      { header: 'Order', key: 'order' },
      { header: 'Designation Name', key: 'name' },
      {
        header: 'Workload Eligibility',
        value: (row) =>
          row.category !== 'TA_INSTRUCTOR'
            ? 'Regular Faculty (Main + TA)'
            : row.allowMainFaculty
              ? 'TA + Main Faculty Mode (R1-R4)'
              : 'TA Mode Only (R2-R4)',
      },
      { header: 'Status', value: (row) => row.isEnabled === false ? 'Disabled' : 'Active' },
      { header: 'Created At', value: (row) => row.createdAt ? new Date(row.createdAt).toLocaleString() : '' }
    ];

    const payload = {
      fileName: 'Designations',
      title: 'Designations Export',
      columns,
      rows: designations,
      sheetName: 'Designations'
    };

    if (format === 'csv') return exportAsCSV(payload);
    if (format === 'excel') return exportAsExcel(payload);
  };

  const fetchDesignations = async () => {
    try {
      setLoading(true);
      const res = await fetch(`${API}/deva/designations/admin?_t=${Date.now()}`, {
        headers: authJsonHeaders(),
        cache: 'no-store',
      });
      const data = await res.json();
      if (data.success) {
        setDesignations(data.data);
      } else {
        showToast.error(formatApiError(data, 'Failed to fetch designations.'));
      }
    } catch (err) {
      console.error('Failed to fetch admin designations', err);
      showToast.error(MESSAGES.NETWORK_ERROR);
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!name.trim()) {
      setNameError('Designation name is required.');
      return;
    }

    setIsSaving(true);
    setNameError('');

    try {
      const resolvedAllowMain = category === 'FACULTY' ? true : Boolean(allowMainFaculty);
      const payload = {
        name: name.trim(),
        order: Number(order) || 0,
        category,
        allowMainFaculty: resolvedAllowMain,
        ...(editId ? { isEnabled } : {}),
      };
      const url = editId ? `${API}/deva/designations/${editId}` : `${API}/deva/designations`;
      const method = editId ? 'PUT' : 'POST';

      const res = await fetch(url, {
        method,
        headers: authJsonHeaders(),
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setName('');
        setOrder('');
        setCategory('FACULTY');
        setAllowMainFaculty(false);
        setIsEnabled(true);
        setEditId(null);
        showToast.success(editId ? 'Designation updated successfully.' : 'Designation created successfully.');
        fetchDesignations();
        window.dispatchEvent(new CustomEvent('wlm:designations_reload'));
        if (onUpdated) onUpdated();
      } else {
        if (data.message && data.message.toLowerCase().includes('already exists')) {
          setNameError(data.message);
        }
        showToast.error(formatApiError(data, 'Error saving designation.'));
      }
    } catch (err) {
      console.error(err);
      showToast.error(formatApiError(err, MESSAGES.NETWORK_ERROR));
    } finally {
      setIsSaving(false);
    }
  };

  const handleEdit = (d) => {
    setEditId(d._id);
    setName(d.name);
    setOrder(d.order ?? '');
    setCategory(d.category || 'FACULTY');
    setAllowMainFaculty(hasMainFacultyAccess(d));
    setIsEnabled(d.isEnabled !== false);
    setNameError('');
  };

  const handleToggleMainFacultyMode = async (d) => {
    if (!d?._id || togglingId) return;
    const effectiveCat = isTaCategory(d) ? 'TA_INSTRUCTOR' : (d.category || 'FACULTY');
    const currentMode = hasMainFacultyAccess({ ...d, category: effectiveCat });
    const nextMode = !currentMode;

    setTogglingId(d._id);
    setDesignations(prev =>
      prev.map(item => (item._id === d._id ? { ...item, category: effectiveCat, allowMainFaculty: nextMode } : item))
    );
    try {
      const res = await fetch(`${API}/deva/designations/${d._id}`, {
        method: 'PUT',
        headers: authJsonHeaders(),
        body: JSON.stringify({ category: effectiveCat, allowMainFaculty: nextMode }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        const updatedDoc = data.data || {};
        setDesignations(prev =>
          prev.map(item => (item._id === d._id ? { ...item, ...updatedDoc } : item))
        );
        const finalMode = Boolean(updatedDoc.allowMainFaculty ?? nextMode);
        showToast.success(
          finalMode
            ? `${d.name}: Main Faculty + TA Mode ON (R1–R4)`
            : `${d.name}: TA Mode Only (R2–R4)`
        );
        window.dispatchEvent(new CustomEvent('wlm:designations_reload'));
        if (onUpdated) onUpdated();
      } else {
        setDesignations(prev => prev.map(item => (item._id === d._id ? { ...item, allowMainFaculty: currentMode } : item)));
        showToast.error(formatApiError(data, 'Failed to update designation mode.'));
      }
    } catch (err) {
      setDesignations(prev => prev.map(item => (item._id === d._id ? { ...item, allowMainFaculty: currentMode } : item)));
      showToast.error(formatApiError(err, MESSAGES.NETWORK_ERROR));
    } finally {
      setTogglingId(null);
    }
  };

  const handleToggleEnabled = async (d) => {
    if (!d?._id || togglingId) return;
    const prevEnabled = d.isEnabled !== false;
    const nextEnabled = !prevEnabled;

    setTogglingId(`active_${d._id}`);
    setDesignations(prev => prev.map(item => (item._id === d._id ? { ...item, isEnabled: nextEnabled } : item)));
    try {
      const res = await fetch(`${API}/deva/designations/${d._id}`, {
        method: 'PUT',
        headers: authJsonHeaders(),
        body: JSON.stringify({ isEnabled: nextEnabled }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        const updatedDoc = data.data || {};
        setDesignations(prev => prev.map(item => (item._id === d._id ? { ...item, ...updatedDoc } : item)));
        showToast.success(`${d.name} is now ${nextEnabled ? 'Active' : 'Disabled'}.`);
        window.dispatchEvent(new CustomEvent('wlm:designations_reload'));
        if (onUpdated) onUpdated();
      } else {
        setDesignations(prev => prev.map(item => (item._id === d._id ? { ...item, isEnabled: prevEnabled } : item)));
        showToast.error(formatApiError(data, 'Failed to toggle status.'));
      }
    } catch (err) {
      setDesignations(prev => prev.map(item => (item._id === d._id ? { ...item, isEnabled: prevEnabled } : item)));
      showToast.error(formatApiError(err, MESSAGES.NETWORK_ERROR));
    } finally {
      setTogglingId(null);
    }
  };

  const handleDelete = async (id, desigName) => {
    if (!window.confirm(`Are you sure you want to delete or disable designation "${desigName || 'this designation'}"?`)) return;
    setIsDeleting(true);
    try {
      const res = await fetch(`${API}/deva/designations/${id}`, {
        method: 'DELETE',
        headers: authJsonHeaders()
      });
      const data = await res.json();
      if (res.ok && data.success) {
        if (data.data?.deactivated) {
          showToast.warning(data.data.message || 'Designation disabled because active faculty members are using it.');
        } else {
          showToast.success('Designation deleted successfully.');
        }
        fetchDesignations();
        window.dispatchEvent(new CustomEvent('wlm:designations_reload'));
        if (onUpdated) onUpdated();
      } else {
        showToast.error(formatApiError(data, 'Error deleting designation.'));
      }
    } catch (err) {
      console.error(err);
      showToast.error(formatApiError(err, MESSAGES.NETWORK_ERROR));
    } finally {
      setIsDeleting(false);
    }
  };

  const handleCancel = () => {
    setEditId(null);
    setName('');
    setOrder('');
    setCategory('FACULTY');
    setAllowMainFaculty(false);
    setIsEnabled(true);
    setNameError('');
  };

  const content = (
    <>
      <div className="dmm-header" style={isStandalone ? { display: 'none' } : {}}>
        <h3>Manage Designations</h3>
        {!isStandalone && <button className="dmm-close" onClick={onClose}>✕</button>}
      </div>
      
      <form className="dmm-form" onSubmit={handleSave}>
        <div className="dmm-name-field">
          <input 
            type="text" 
            placeholder="Designation Name *" 
            value={name} 
            aria-invalid={!!nameError}
            onChange={(e) => {
              setName(e.target.value);
              if (nameError) setNameError('');
            }} 
            required 
          />
          <FieldError error={nameError} />
        </div>
        <select
          className="dmm-cat-select"
          value={category}
          onChange={(e) => {
            const nextCat = e.target.value;
            setCategory(nextCat);
            if (!editId) {
              setAllowMainFaculty(nextCat === 'FACULTY' ? true : hasMainFacultyAccess({ name, category: nextCat }));
            }
          }}
          title="Workload eligibility rule for this designation"
        >
          <option value="FACULTY">Regular Faculty (Main, Supporting, R2-R4)</option>
          <option value="TA_INSTRUCTOR">TA / Instructor Role (Toggle Main Faculty Access)</option>
        </select>
        {category === 'TA_INSTRUCTOR' && (
          <label className="dmm-mode-check" title="OFF = TA Mode Only (R2-R4) | ON = Also has access to Main Faculty Mode (R1-R4)">
            <input
              type="checkbox"
              checked={allowMainFaculty}
              onChange={(e) => setAllowMainFaculty(e.target.checked)}
            />
            <span>Main Faculty Mode ({allowMainFaculty ? 'ON · Main + TA' : 'OFF · TA Only'})</span>
          </label>
        )}
        <input 
          className="dmm-order-input"
          type="number" 
          placeholder="Order (Optional)" 
          value={order} 
          onChange={(e) => setOrder(e.target.value)} 
        />
        {editId && (
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '13px', fontWeight: 500, color: '#334155', whiteSpace: 'nowrap', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={isEnabled}
              onChange={(e) => setIsEnabled(e.target.checked)}
            />
            Active
          </label>
        )}
        <div className="dmm-btn-group">
          <button type="submit" className="dmm-btn-save" disabled={isSaving}>
            {isSaving ? 'Saving...' : (editId ? 'Update' : 'Add')}
          </button>
          {editId && <button type="button" className="dmm-btn-cancel" disabled={isSaving} onClick={handleCancel}>Cancel</button>}
          <button type="button" className="dmm-btn-cancel" onClick={() => handleExport('csv')} title="Export as CSV">CSV</button>
          <button type="button" className="dmm-btn-cancel" onClick={() => handleExport('excel')} title="Export as Excel">Excel</button>
        </div>
      </form>

      <div className="dmm-list-wrap">
        {loading ? (
          <p style={{ padding: '12px' }}>Loading...</p>
        ) : isMobile ? (
          <div className="nm-card-list">
            {designations.length === 0 ? (
              <div className="nm-card" style={{ textAlign: 'center', color: '#64748b', padding: '18px' }}>
                No designations found.
              </div>
            ) : designations.map((d) => {
              const isTaCat = isTaCategory(d);
              const hasMainMode = hasMainFacultyAccess({ ...d, category: isTaCat ? 'TA_INSTRUCTOR' : (d.category || 'FACULTY') });
              const isActive = d.isEnabled !== false;
              return (
              <div key={d._id} className="nm-card">
                <div className="nm-card-head">
                  <div className="nm-card-identity">
                    <span className="nm-avatar" style={{ width: '34px', height: '34px', fontSize: '12px' }}>#{d.order}</span>
                    <div className="nm-card-title-wrap">
                      <h4 className="nm-card-title">{d.name}</h4>
                      <div className="nm-card-sub">
                        {!isTaCat ? (
                          <span className="nm-badge nm-badge-indigo">Regular Faculty</span>
                        ) : hasMainMode ? (
                          <span className="nm-badge nm-badge-emerald">Main Faculty + TA (R1–R4)</span>
                        ) : (
                          <span className="nm-badge nm-badge-amber">TA Mode Only (R2–R4)</span>
                        )}
                        {!isActive && (
                          <span className="nm-badge nm-badge-slate">Disabled</span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
                <div className="dmm-mobile-toggle-row">
                  <div className="dmm-mobile-toggle-info">
                    <span className="dmm-mobile-toggle-title">Active Status</span>
                    <span className="dmm-mobile-toggle-sub">
                      {isActive ? 'Enabled across dropdowns & forms' : 'Hidden from new assignments'}
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isActive}
                    aria-label={`Toggle active status for ${d.name}`}
                    disabled={togglingId === `active_${d._id}` || isSaving || isDeleting}
                    className={`dmm-switch${isActive ? ' is-on' : ''}`}
                    onClick={() => handleToggleEnabled(d)}
                  >
                    <span className="dmm-switch-knob" />
                  </button>
                </div>
                {isTaCat && (
                  <div className="dmm-mobile-toggle-row">
                    <div className="dmm-mobile-toggle-info">
                      <span className="dmm-mobile-toggle-title">Main Faculty Mode</span>
                      <span className="dmm-mobile-toggle-sub">
                        {hasMainMode ? 'ON: Main Faculty + TA allowed' : 'OFF: Restricted to TA Mode (R2–R4)'}
                      </span>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={hasMainMode}
                      aria-label={`Toggle Main Faculty Mode for ${d.name}`}
                      disabled={togglingId === d._id || isSaving || isDeleting}
                      className={`dmm-switch${hasMainMode ? ' is-on' : ''}`}
                      onClick={() => handleToggleMainFacultyMode(d)}
                    >
                      <span className="dmm-switch-knob" />
                    </button>
                  </div>
                )}
                <div className="nm-card-actions">
                  <button type="button" className="nm-action-btn nm-action-edit" disabled={isSaving || isDeleting} onClick={() => handleEdit(d)}>
                    ✎ Edit
                  </button>
                  <button type="button" className="nm-action-btn nm-action-delete" disabled={isSaving || isDeleting} onClick={() => handleDelete(d._id, d.name)}>
                    🗑 Delete
                  </button>
                </div>
              </div>
              );
            })}
          </div>
        ) : (
          <table className="dmm-table">
            <thead>
              <tr>
                <th>Order</th>
                <th>Name</th>
                <th>Active</th>
                <th>Workload Eligibility &amp; Mode</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {designations.map(d => {
                const isTaCat = isTaCategory(d);
                const hasMainMode = hasMainFacultyAccess({ ...d, category: isTaCat ? 'TA_INSTRUCTOR' : (d.category || 'FACULTY') });
                const isActive = d.isEnabled !== false;
                return (
                <tr key={d._id}>
                  <td>{d.order}</td>
                  <td>
                    <strong>{d.name}</strong>
                    {!isActive && (
                      <span style={{ marginLeft: '8px', fontSize: '11px', color: '#94a3b8', background: '#f1f5f9', padding: '2px 6px', borderRadius: '4px' }}>Disabled</span>
                    )}
                  </td>
                  <td>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={isActive}
                      aria-label={`Toggle active status for ${d.name}`}
                      disabled={togglingId === `active_${d._id}` || isSaving || isDeleting}
                      className={`dmm-switch${isActive ? ' is-on' : ''}`}
                      onClick={() => handleToggleEnabled(d)}
                      title={isActive ? 'Active (click to disable)' : 'Disabled (click to enable)'}
                    >
                      <span className="dmm-switch-knob" />
                    </button>
                  </td>
                  <td>
                    {!isTaCat ? (
                      <span className="dmm-badge-faculty" title="Eligible for Main, Supporting, and R2-R4">Regular Faculty (Main + TA)</span>
                    ) : (
                      <div className="dmm-mode-cell">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={hasMainMode}
                          aria-label={`Toggle Main Faculty Mode for ${d.name}`}
                          disabled={togglingId === d._id || isSaving || isDeleting}
                          className={`dmm-switch${hasMainMode ? ' is-on' : ''}`}
                          onClick={() => handleToggleMainFacultyMode(d)}
                          title={hasMainMode ? 'ON: Main Faculty + TA Mode (click to switch to TA Only)' : 'OFF: TA Mode Only (click to enable Main Faculty Mode)'}
                        >
                          <span className="dmm-switch-knob" />
                        </button>
                        <span className={hasMainMode ? 'dmm-badge-dual' : 'dmm-badge-ta'}>
                          {hasMainMode ? 'ON · Main Faculty + TA' : 'OFF · TA Only (R2–R4)'}
                        </span>
                      </div>
                    )}
                  </td>
                  <td>
                    <button className="dmm-action-btn edit" disabled={isSaving || isDeleting} onClick={() => handleEdit(d)}>Edit</button>
                    <button className="dmm-action-btn delete" disabled={isSaving || isDeleting} onClick={() => handleDelete(d._id, d.name)}>Delete</button>
                  </td>
                </tr>
                );
              })}
              {designations.length === 0 && (
                <tr><td colSpan="5" style={{textAlign: 'center', padding: '12px'}}>No designations found.</td></tr>
              )}
            </tbody>
          </table>
        )}
      </div>
    </>
  );

  if (isStandalone) {
    return <div className="dmm-standalone">{content}</div>;
  }

  return (
    <div className="dmm-overlay" onClick={onClose}>
      <div className="dmm-modal" onClick={e => e.stopPropagation()}>
        {content}
      </div>
    </div>
  );
};

export default DesignationManagementModal;
