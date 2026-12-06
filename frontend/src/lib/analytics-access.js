import { hasPermission, P } from './permissions';
export const analyticsAllowed=session=>[P.ASSESS_MANAGE,P.ASSESS_GRADE,P.ASSESS_RELEASE].some(p=>hasPermission(session,p));
