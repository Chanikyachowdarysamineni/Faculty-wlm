/**
 * Dynamic Designation Mode & Eligibility Helpers
 *
 * Uses live database metadata (`category` and `allowMainFaculty`) returned by
 * `/deva/designations`, `/deva/stats/dashboard-analytics`, and `/deva/faculty`.
 * Only falls back to name heuristics for unsaved/manual "__other__" entries.
 */

const normalizeName = (val = '') =>
  String(val || '').trim().toLowerCase().replace(/[\s_-]+/g, ' ');

const fallbackIsTaName = (rawName = '') => {
  const n = normalizeName(rawName);
  if (!n) return false;
  return (
    n === 'ta' ||
    n === 'ti' ||
    n.includes('teaching associate') ||
    n.includes('teaching assistant') ||
    n.includes('teaching instructor')
  );
};

export const findDesignationRecord = (target, designationsList = []) => {
  if (!target || !Array.isArray(designationsList) || designationsList.length === 0) {
    return null;
  }
  const targetId = typeof target === 'object' ? (target.designationId || target._id || target.id) : null;
  const rawName = typeof target === 'object' ? (target.designation || target.name || '') : String(target || '');
  const cleanName = String(rawName || '').trim().toLowerCase();

  return (
    designationsList.find((d) => {
      const dId = d._id || d.id || d.designationId;
      if (targetId && dId && String(dId) === String(targetId)) return true;
      return cleanName && String(d.name || d.designation || '').trim().toLowerCase() === cleanName;
    }) || null
  );
};

export const isTaCategory = (target, designationsList = []) => {
  if (!target) return false;
  if (typeof target === 'object') {
    if (target.category === 'TA_INSTRUCTOR') return true;
    if (target.category === 'FACULTY') return false;
  }
  const rec = findDesignationRecord(target, designationsList);
  if (rec) {
    if (rec.category === 'TA_INSTRUCTOR') return true;
    if (rec.category === 'FACULTY') return false;
  }
  const rawName = typeof target === 'object' ? (target.designation || target.name || '') : String(target || '');
  return fallbackIsTaName(rawName);
};

export const hasMainFacultyAccess = (target, designationsList = []) => {
  if (!isTaCategory(target, designationsList)) return true;
  if (typeof target === 'object' && typeof target?.allowMainFaculty === 'boolean') {
    return target.allowMainFaculty;
  }
  const rec = findDesignationRecord(target, designationsList);
  if (rec && typeof rec.allowMainFaculty === 'boolean') {
    return rec.allowMainFaculty;
  }
  const rawName = typeof target === 'object' ? (target.designation || target.name || '') : String(target || '');
  return normalizeName(rawName).includes('teaching associate');
};

export const isTaOnlyDesignation = (target, designationsList = []) => {
  return isTaCategory(target, designationsList) && !hasMainFacultyAccess(target, designationsList);
};
