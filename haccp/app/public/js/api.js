export const auth = { token: sessionStorage.getItem('haccpAdmin') || '' };

export function setAdminToken(token) {
  auth.token = token || '';
  if (token) sessionStorage.setItem('haccpAdmin', token);
  else sessionStorage.removeItem('haccpAdmin');
}

export async function api(method, url, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (auth.token) headers['X-Admin-Token'] = auth.token;
  const res = await fetch(`api/${url}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let data = null;
  try { data = await res.json(); } catch { /* leer */ }
  if (!res.ok) {
    const err = new Error((data && data.error) || `Fehler ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export async function download(url, filename) {
  const res = await fetch(`api/${url}`, { headers: auth.token ? { 'X-Admin-Token': auth.token } : {} });
  if (!res.ok) throw new Error(`Fehler ${res.status}`);
  const blob = await res.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
