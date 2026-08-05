import { PBKDF2_ITERATIONS } from "./config.js";

const DB_NAME = "monthly-balance-vault";
const DB_VERSION = 1;
const STORE_NAME = "vault";
const VAULT_KEY = "main";
const encoder = new TextEncoder();
const decoder = new TextDecoder();

// PINは画面側だけでなく、暗号化APIの入口でも厳密に確認します。
// これで将来別画面を追加しても短いPINで保存してしまいません。
export function isValidPin(pin) {
  return /^\d{4}$/.test(String(pin ?? ""));
}

function assertValidPin(pin) {
  if (!isValidPin(pin)) throw new Error("暗証番号は数字4桁で入力してください。");
}

function bytesToBase64(bytes) {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index]);
  return btoa(binary);
}

function base64ToBytes(value) {
  const binary = atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withStore(mode, operation) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, mode);
    const store = transaction.objectStore(STORE_NAME);
    const request = operation(store);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    transaction.oncomplete = () => db.close();
    transaction.onerror = () => reject(transaction.error);
  });
}

async function getEnvelope() {
  return withStore("readonly", (store) => store.get(VAULT_KEY));
}

async function putEnvelope(envelope) {
  return withStore("readwrite", (store) => store.put(envelope, VAULT_KEY));
}

async function deriveKey(pin, salt, iterations = PBKDF2_ITERATIONS) {
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(pin),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function encryptState(key, state) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = encoder.encode(JSON.stringify(state));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext);
  return {
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(ciphertext)),
  };
}

export async function vaultExists() {
  return Boolean(await getEnvelope());
}

export async function createVault(pin, initialState) {
  assertValidPin(pin);
  // 既存の暗号化データを「新規設定」で上書きしない安全弁です。
  if (await vaultExists()) throw new Error("保存データがあります。暗証番号を入力して解除してください。");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(pin, salt);
  const encrypted = await encryptState(key, initialState);
  await putEnvelope({
    version: 1,
    salt: bytesToBase64(salt),
    iterations: PBKDF2_ITERATIONS,
    ...encrypted,
    updatedAt: new Date().toISOString(),
  });
  return { key, state: initialState };
}

export async function unlockVault(pin) {
  assertValidPin(pin);
  const envelope = await getEnvelope();
  if (!envelope) throw new Error("保存データがありません。");
  try {
    const salt = base64ToBytes(envelope.salt);
    const key = await deriveKey(pin, salt, envelope.iterations);
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: base64ToBytes(envelope.iv) },
      key,
      base64ToBytes(envelope.ciphertext),
    );
    return { key, state: JSON.parse(decoder.decode(plaintext)) };
  } catch {
    throw new Error("暗証番号が違います。");
  }
}

export async function saveVault(key, state) {
  if (!key || typeof state !== "object" || !state) throw new Error("保存するデータが不正です。");
  const envelope = await getEnvelope();
  if (!envelope) throw new Error("保存先が見つかりません。");
  const encrypted = await encryptState(key, state);
  await putEnvelope({ ...envelope, ...encrypted, updatedAt: new Date().toISOString() });
}

export function deleteVault() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("別の画面でアプリが開かれています。"));
  });
}
