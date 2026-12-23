export async function getHealth() {
  const res = await fetch('/api/health');
  if (!res.ok) throw new Error('API unavailable');
  return res.json();
}

export async function listDocuments(type) {
  const q = type ? `?type=${encodeURIComponent(type)}` : '';
  const res = await fetch(`/api/documents${q}`);
  if (!res.ok) throw new Error('Failed to load documents');
  return res.json();
}

export async function createDocument(payload) {
  const res = await fetch('/api/documents', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error('Failed to create document');
  return res.json();
}

export async function updateDocument(id, payload) {
  const res = await fetch(`/api/documents/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error('Failed to update document');
  return res.json();
}

export async function deleteDocument(id) {
  const res = await fetch(`/api/documents/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error('Failed to delete document');
  return res.json();
}

export async function getState(key) {
  const res = await fetch(`/api/state/${encodeURIComponent(key)}`);
  if (!res.ok) throw new Error('Failed to load state');
  return res.json();
}

export async function putState(key, value) {
  const res = await fetch(`/api/state/${encodeURIComponent(key)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ value }),
  });
  if (!res.ok) throw new Error('Failed to save state');
  return res.json();
}

export async function rustHash(text) {
  const res = await fetch('/api/rust/hash', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  });
  if (!res.ok) throw new Error('Rust engine unavailable');
  return res.json();
}

export async function rustPassword(opts) {
  const res = await fetch('/api/rust/password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(opts),
  });
  if (!res.ok) throw new Error('Rust engine unavailable');
  return res.json();
}

export async function rustUuids(count = 5) {
  const res = await fetch(`/api/rust/uuid?count=${count}`);
  if (!res.ok) throw new Error('Rust engine unavailable');
  return res.json();
}

export async function rustTextStats(text) {
  const res = await fetch('/api/rust/text/stats', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  });
  if (!res.ok) throw new Error('Rust engine unavailable');
  return res.json();
}

export async function rustBase64(text, mode = 'encode') {
  const res = await fetch('/api/rust/base64', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, mode }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Rust Base64 error');
  return data;
}
