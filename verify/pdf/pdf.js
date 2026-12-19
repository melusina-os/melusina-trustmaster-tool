'use strict';
const byId = id => document.getElementById(id);
const form = byId('check');
const submit = byId('submit');
const result = byId('result');
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const hex = data => Array.from(new Uint8Array(data), b => b.toString(16).padStart(2, '0')).join('');
const hash = data => crypto.subtle.digest('SHA-256', data);

function publicKey(text) {
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  if (text.length < 32 || text.length > 44) return null;
  let value = 0n;
  for (const letter of text) {
    const digit = alphabet.indexOf(letter);
    if (digit < 0) return null;
    value = value * 58n + BigInt(digit);
  }
  if (value === 0n) return null;
  const bytes = [];
  while (value > 0n) {
    bytes.unshift(Number(value & 255n));
    value >>= 8n;
  }
  const zeros = text.match(/^1*/)[0].length;
  return zeros + bytes.length === 32 ? new Uint8Array([...Array(zeros).fill(0), ...bytes]) : null;
}

function readProof(raw) {
  try {
    const {payload, signature, stamp} = JSON.parse(raw);
    if (typeof payload !== 'string' || typeof stamp !== 'string' || typeof signature !== 'string' ||
        !/^[0-9a-f]{128}$/.test(signature) || JSON.stringify({payload, signature, stamp}) !== raw) return null;
    const {v, type, asset, revision, bytes, sha256, stamp: id} = JSON.parse(payload);
    const fields = {v, type, asset, revision, bytes, sha256, stamp: id};
    if (v !== 1 || type !== 'pearlkit.pdf.v1' || typeof asset !== 'string' ||
        !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/.test(asset) || !Number.isSafeInteger(revision) || revision < 1 ||
        !Number.isSafeInteger(bytes) || bytes < 5 || typeof sha256 !== 'string' || typeof id !== 'string' ||
        !/^[0-9a-f]{64}$/.test(sha256) || !/^[0-9a-f]{64}$/.test(id) || JSON.stringify(fields, null, 2) !== payload) return null;
    const binary = atob(stamp);
    if (binary.length > 32768 || btoa(binary) !== stamp) return null;
    const receipt = Uint8Array.from(binary, ch => ch.charCodeAt(0));
    const {record} = JSON.parse(decoder.decode(receipt));
    if (record.version.asset !== asset || record.version.kind !== 'pdf' || record.version.number !== revision ||
        record.sha256 !== sha256 || record.bytes !== bytes) return null;
    return {fields, payload, receipt, sig: Uint8Array.from(signature.match(/../g), x => parseInt(x, 16))};
  } catch { return null; }
}

async function verify(pdf, file, issuer) {
  const key = publicKey(issuer);
  if (!key) throw Error('Enter a trusted 32-byte public key in base58.');
  if (pdf.size > 64 * 1024 * 1024 || file.size > 65536) throw Error('Choose a PDF up to 64 MiB and a proof up to 64 KiB.');
  if (!globalThis.crypto?.subtle) throw Error('Open the page in a secure browser context to verify signatures.');
  const proof = readProof(decoder.decode(await file.arrayBuffer()));
  if (!proof) throw Error('Choose the original PearlKit PDF proof file without editing or reformatting it.');
  const {fields, payload, sig, receipt} = proof;
  let signer;
  try {
    signer = await crypto.subtle.importKey('raw', key, 'Ed25519', false, ['verify']);
  } catch { throw Error('The browser could not load this Ed25519 public key.'); }
  if (!await crypto.subtle.verify('Ed25519', signer, sig, await hash(encoder.encode(payload)))) {
    throw Error('The signature does not match the trusted issuer and signed fields.');
  }
  const label = encoder.encode('pearlkit-stamp-v1\0');
  const message = new Uint8Array(label.length + receipt.length);
  message.set(label);
  message.set(receipt, label.length);
  if (hex(await hash(message)) !== fields.stamp) throw Error('The attached receipt differs from the one the issuer signed.');
  if (pdf.size !== fields.bytes || await pdf.slice(0, 5).text() !== '%PDF-' ||
      hex(await hash(await pdf.arrayBuffer())) !== fields.sha256) throw Error('The PDF differs from the file the issuer signed.');
  return fields;
}

let run = 0;
function reset() {
  run++;
  submit.disabled = false;
  result.hidden = true;
  byId('values').replaceChildren();
}
form.addEventListener('input', reset);
form.addEventListener('change', reset);
form.addEventListener('submit', async event => {
  event.preventDefault();
  reset();
  const current = run;
  submit.disabled = true;
  try {
    const fields = await verify(byId('document').files[0], byId('proof').files[0], byId('issuer').value.trim());
    if (current !== run) return;
    result.dataset.state = 'pass';
    byId('title').textContent = 'PDF signature matches';
    byId('detail').textContent = 'The issuer signed this PDF digest and receipt ID. Document status is unknown.';
    for (const [label, value] of [['Reference', fields.asset], ['Revision', fields.revision], ['PDF SHA-256', fields.sha256], ['Receipt ID', fields.stamp]]) {
      const dt = document.createElement('dt'), dd = document.createElement('dd');
      dt.textContent = label;
      dd.textContent = value;
      byId('values').append(dt, dd);
    }
  } catch (error) {
    if (current !== run) return;
    result.dataset.state = 'fail';
    byId('title').textContent = 'PDF verification failed';
    byId('detail').textContent = error.message;
  } finally {
    if (current === run) {
      submit.disabled = false;
      result.hidden = false;
      result.scrollIntoView({block: 'nearest'});
    }
  }
});
reset();
