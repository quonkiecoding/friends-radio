// The owner's password for the local website. Only a salted hash is stored, in owner.json.
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { STYLE } from "./style.ts";

const hash = (password: string, salt: string) => scryptSync(password, salt, 32);

export const strong = (p: string) => p.length >= 12 && /[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p);
const RULE = "At least 12 characters, with a small letter, a capital letter and a number.";

export function createLogin(file: string) {
  const sessions = new Set<string>(); // forgotten when the app closes
  let failures = 0;
  let lockedUntil = 0;

  async function stored(): Promise<{ salt: string; hash: string } | undefined> {
    try {
      return JSON.parse(await readFile(file, "utf8"));
    } catch (error) {
      // A damaged file must not let someone choose a new password.
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  }

  // Returns a problem to show, or "" when the password is right. Five misses lock for a minute.
  async function check(password: string) {
    if (Date.now() < lockedUntil) return "Too many tries. Wait a minute.";
    const owner = await stored();
    if (owner && timingSafeEqual(hash(password, owner.salt), Buffer.from(owner.hash, "hex"))) {
      failures = 0;
      return "";
    }
    if (++failures >= 5) {
      failures = 0;
      lockedUntil = Date.now() + 60_000;
    }
    return "Wrong password.";
  }

  const token = (request: IncomingMessage) => request.headers.cookie?.match(/(?:^|;\s*)happify=(\w+)/)?.[1] ?? "";

  return {
    check,
    loggedIn: (request: IncomingMessage) => sessions.has(token(request)),
    logout: (request: IncomingMessage) => void sessions.delete(token(request)),
    start() {
      const id = randomBytes(32).toString("hex");
      sessions.add(id);
      return `happify=${id}; HttpOnly; SameSite=Strict; Path=/`;
    },
    // First run: saves the password. Returns a problem to show, or "".
    async create(password: string, again: string) {
      if (!strong(password)) return `Password too weak. ${RULE}`;
      if (password !== again) return "The two passwords do not match.";
      const salt = randomBytes(16).toString("hex");
      // "wx" never replaces an existing password.
      await writeFile(file, JSON.stringify({ salt, hash: hash(password, salt).toString("hex") }), { flag: "wx", mode: 0o600 });
      return "";
    },
    async page(message = "") {
      const first = !(await stored());
      const field = (name: string, label: string) => `<input type="password" name="${name}" placeholder="${label}" required${first ? ' minlength="12"' : ""}>`;
      return `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Happify login</title><style>${STYLE}</style>
<header><h1>${first ? "Create your owner login" : "Owner login"}</h1></header>
<section class="card">
${first ? `<p><b>This will be your login.</b> You need it to open and control Happify. ${RULE}</p>` : ""}
${message ? `<p class="note">${message}</p>` : ""}
<form method="post" action="/login">${field("password", "Password")}${first ? field("again", "Repeat password") : ""}
<button>${first ? "Create login" : "Log in"}</button></form>
</section></html>`;
    },
    isNew: async () => !(await stored()),
  };
}
