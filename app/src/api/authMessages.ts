const CHECK = 'Check your email and password.';

function pathHead(issue: unknown): { field: unknown; code: unknown } {
  if (typeof issue !== 'object' || issue === null) return { field: undefined, code: undefined };
  const i = issue as { path?: unknown; code?: unknown };
  return { field: Array.isArray(i.path) ? i.path[0] : undefined, code: i.code };
}

export function signUpBadRequestMessage(body: unknown): string {
  const issues = typeof body === 'object' && body !== null ? (body as { issues?: unknown }).issues : undefined;
  if (!Array.isArray(issues)) return CHECK;
  const parts: string[] = [];
  const heads = issues.map(pathHead);
  if (heads.some((h) => h.field === 'email')) parts.push("That email address isn't valid.");
  const pw = heads.filter((h) => h.field === 'password');
  if (pw.some((h) => h.code === 'too_small')) parts.push('The password needs at least 8 characters.');
  else if (pw.some((h) => h.code === 'too_big')) parts.push('The password can have at most 256 characters.');
  return parts.length ? parts.join(' ') : CHECK;
}
