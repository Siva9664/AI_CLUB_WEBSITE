import { useResource } from '../../lib/useResource';

/** Server-authorized assessment list for the signed-in student; refreshed every 60 s, on focus and on tab return. */
export function useStudentAssessmentsV1(enabled = true) {
  const { data, loading, error, retry } = useResource('/student/assessments', { enabled, revalidate: 60_000 });
  return { items: Array.isArray(data?.items) ? data.items : [], loading, error, retry };
}
