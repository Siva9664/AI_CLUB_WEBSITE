import {hasPermission,PERMISSIONS} from '../../../shared/permissions';
export const analyticsAllowed=session=>[PERMISSIONS.MANAGE_ASSESSMENTS,PERMISSIONS.GRADE_ASSESSMENTS,PERMISSIONS.RELEASE_ASSESSMENTS].some(p=>hasPermission(session,p));
