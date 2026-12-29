'use client'

import { useState, type ReactNode } from 'react'
import { Download, FileLock2, KeyRound, Lock, Plus, ScanSearch, ShieldCheck, Sparkles, Unlock } from 'lucide-react'
import { CopyButton } from '../Markdown'
import { auditCrypto, cryptoRules, decryptBytes, decryptText, decryptWith, digest, encryptBytes, encryptFor, encryptText, estimateBits, generatePair, generatePassword, hmac, PBKDF2_ITERATIONS, sign, utf8, verify, type CryptoHit } from '../../lib/crypto'
import { uid, type Finding, type WorkspaceFile } from '../../lib/harness'
import { tools } from '../../lib/tools'

type Props = { files: WorkspaceFile[]; onAsk: (prompt: string) => void; onOpenTool: (key: string) => void; onAddFindings: (findings: Finding[]) => void }
const tabs = [['encrypt', 'Encrypt'], ['keys', 'Keys & signatures'], ['hash', 'Hash & passwords'], ['audit', 'Crypto audit'], ['vault', 'Encrypted backup'], ['ai', 'AI encryption tools']] as const

function download(name: string, data: BlobPart) {
  const url = URL.createObjectURL(new Blob([data]))
  const link = document.createElement('a'); link.href = url; link.download = name; link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function Panel({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return <section className="panel stack tight"><div className="panel-head"><div><h2>{title}</h2><p>{note}</p></div></div>{children}</section>
}
function Output({ value }: { value: string }) {
  return value ? <><div className="output-box">{value}</div><div><CopyButton text={value} /></div></> : null
}
function Area({ label, value, set, rows = 4 }: { label: string; value: string; set: (value: string) => void; rows?: number }) {
  return <textarea className="runner-input mono" rows={rows} aria-label={label} placeholder={label} value={value} onChange={(event) => set(event.target.value)} />
}
function Secret({ label, value, set }: { label: string; value: string; set: (value: string) => void }) {
  return <input className="field" type="password" autoComplete="off" aria-label={label} placeholder={label} value={value} onChange={(event) => set(event.target.value)} />
}
function Strength({ bits }: { bits: number }) {
  const tone = bits >= 80 ? 'var(--status-good)' : bits >= 50 ? 'var(--status-warning)' : 'var(--status-critical)'
  return <><div className="meter"><span style={{ width: `${Math.min(100, bits)}%`, background: tone }} /></div><span className="muted small">About {bits} bits · {bits >= 80 ? 'Strong' : bits >= 50 ? 'Fair' : 'Weak'}</span></>
}

export function CryptoLab({ files, onAsk, onOpenTool, onAddFindings }: Props) {
  const [tab, setTab] = useState<(typeof tabs)[number][0]>('encrypt')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [pass, setPass] = useState('')
  const [text, setText] = useState('')
  const [out, setOut] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [pair, setPair] = useState({ publicKey: '', privateKey: '' })
  const [message, setMessage] = useState('')
  const [signature, setSignature] = useState('')
  const [keyResult, setKeyResult] = useState('')
  const [hashes, setHashes] = useState('')
  const [expected, setExpected] = useState('')
  const [length, setLength] = useState(24)
  const [symbols, setSymbols] = useState(true)
  const [password, setPassword] = useState({ value: '', bits: 0 })
  const [probe, setProbe] = useState('')
  const [code, setCode] = useState('')
  const [hits, setHits] = useState<CryptoHit[] | null>(null)

  async function run(task: () => Promise<void>) {
    setBusy(true); setError('')
    try { await task() } catch (problem) { setError(problem instanceof Error && problem.message ? problem.message : 'The operation failed. Check the key and input format.') }
    finally { setBusy(false) }
  }
  function switchTab(next: typeof tab) { setTab(next); setError(''); setOut(''); setPass(''); setFile(null) }

  function backup() {
    const data: Record<string, string> = {}
    for (let i = 0; i < localStorage.length; i++) { const key = localStorage.key(i)!; if (key.startsWith('omniforge-') && key !== 'omniforge-saved-api-key') data[key] = localStorage.getItem(key)! }
    return run(async () => { download('omniforge-backup.omni', await encryptBytes(utf8(JSON.stringify(data)), pass)); setOut(`Encrypted ${Object.keys(data).length} saved items. API keys are not included.`) })
  }
  function restore() {
    if (!file) return
    return run(async () => {
      const data = JSON.parse(new TextDecoder().decode(await decryptBytes(new Uint8Array(await file.arrayBuffer()), pass))) as Record<string, string>
      if (!window.confirm('Replace the harness data saved in this browser with this backup?')) return
      Object.entries(data).forEach(([key, value]) => { if (key.startsWith('omniforge-') && key !== 'omniforge-saved-api-key' && typeof value === 'string') localStorage.setItem(key, value) })
      window.location.reload()
    })
  }

  const counts = (severity: string) => hits?.filter((hit) => hit.rule.severity === severity).length || 0

  return <div className="stack">
    <div className="chips" role="tablist" aria-label="Encryption lab sections">{tabs.map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'chip active' : 'chip'} onClick={() => switchTab(id)}>{label}</button>)}</div>
    {error && <div className="message-error" role="alert">{error}</div>}

    {tab === 'encrypt' && <div className="grid-2">
      <Panel title="Text encryption" note={`AES-256-GCM with PBKDF2-SHA256, ${PBKDF2_ITERATIONS.toLocaleString()} iterations`}>
        <Secret label="Passphrase" value={pass} set={setPass} />{pass && <Strength bits={estimateBits(pass)} />}
        <Area label="Plaintext to encrypt, or an encrypted envelope to decrypt" value={text} set={setText} rows={6} />
        <div className="detail-actions">
          <button className="primary small" disabled={busy || !pass || !text} onClick={() => run(async () => setOut(await encryptText(text, pass)))}><Lock size={14} /> Encrypt</button>
          <button className="secondary-button" disabled={busy || !pass || !text} onClick={() => run(async () => setOut(await decryptText(text, pass)))}><Unlock size={14} /> Decrypt</button>
        </div>
        <Output value={out} />
      </Panel>
      <Panel title="File encryption" note="The same envelope, for any file. There is no passphrase recovery.">
        <input className="field" type="file" aria-label="File to encrypt or decrypt" onChange={(event) => setFile(event.target.files?.[0] || null)} />
        <Secret label="File passphrase" value={pass} set={setPass} />
        <div className="detail-actions">
          <button className="primary small" disabled={busy || !pass || !file} onClick={() => run(async () => download(`${file!.name}.omni`, await encryptBytes(new Uint8Array(await file!.arrayBuffer()), pass)))}><FileLock2 size={14} /> Encrypt file</button>
          <button className="secondary-button" disabled={busy || !pass || !file} onClick={() => run(async () => download(file!.name.replace(/\.omni$/, '') || 'decrypted', await decryptBytes(new Uint8Array(await file!.arrayBuffer()), pass)))}><Unlock size={14} /> Decrypt file</button>
        </div>
        <p className="muted small"><ShieldCheck size={12} /> Runs entirely in this browser. Nothing is uploaded and no AI model sees it.</p>
      </Panel>
    </div>}

    {tab === 'keys' && <div className="grid-2">
      <Panel title="Key pairs" note="ECDSA P-256 for signatures, RSA-OAEP 3072 for encrypting to someone">
        <div className="detail-actions">
          <button className="primary small" disabled={busy} onClick={() => run(async () => setPair(await generatePair('sign')))}><KeyRound size={14} /> New signing pair</button>
          <button className="secondary-button" disabled={busy} onClick={() => run(async () => setPair(await generatePair('encrypt')))}><KeyRound size={14} /> New encryption pair</button>
        </div>
        <Area label="Public key (PEM) — safe to share" value={pair.publicKey} set={(publicKey) => setPair({ ...pair, publicKey })} rows={6} />
        <Area label="Private key (PEM) — never share" value={pair.privateKey} set={(privateKey) => setPair({ ...pair, privateKey })} rows={6} />
        <p className="muted small">Keys live only on this screen. Copy them into a password manager before leaving.</p>
      </Panel>
      <Panel title="Use a key" note="Sign or verify with a signing pair; encrypt or decrypt with an encryption pair">
        <Area label="Message or envelope" value={message} set={setMessage} />
        <Area label="Signature (base64)" value={signature} set={setSignature} rows={2} />
        <div className="detail-actions">
          <button className="primary small" disabled={busy || !message || !pair.privateKey} onClick={() => run(async () => { setSignature(await sign(pair.privateKey, message)); setKeyResult('') })}>Sign</button>
          <button className="secondary-button" disabled={busy || !message || !signature || !pair.publicKey} onClick={() => run(async () => setKeyResult((await verify(pair.publicKey, message, signature)) ? 'Signature is valid.' : 'Signature does NOT match.'))}>Verify</button>
          <button className="secondary-button" disabled={busy || !message || !pair.publicKey} onClick={() => run(async () => setKeyResult(await encryptFor(pair.publicKey, message)))}>Encrypt to public key</button>
          <button className="secondary-button" disabled={busy || !message || !pair.privateKey} onClick={() => run(async () => setKeyResult(await decryptWith(pair.privateKey, message)))}>Decrypt</button>
        </div>
        <Output value={keyResult} />
      </Panel>
    </div>}

    {tab === 'hash' && <div className="grid-2">
      <Panel title="Hash and HMAC" note="SHA-2 family, with checksum comparison for downloads">
        <Area label="Text to hash" value={text} set={setText} />
        <input className="field" type="file" aria-label="File to hash" onChange={(event) => setFile(event.target.files?.[0] || null)} />
        <input className="field" aria-label="Expected checksum" placeholder="Expected checksum (optional)" value={expected} onChange={(event) => setExpected(event.target.value)} />
        <Secret label="HMAC secret (optional)" value={pass} set={setPass} />
        <button className="primary small" disabled={busy || (!text && !file)} onClick={() => run(async () => {
          const data = file ? new Uint8Array(await file.arrayBuffer()) : utf8(text)
          const all = await Promise.all((['SHA-256', 'SHA-384', 'SHA-512'] as const).map(async (algorithm) => [algorithm, await digest(algorithm, data)]))
          const lines = all.map(([algorithm, value]) => `${algorithm}: ${value}`)
          if (pass && !file) lines.push(`HMAC-SHA256: ${await hmac(pass, text)}`)
          if (expected.trim()) lines.unshift(all.some(([, value]) => value === expected.trim().toLowerCase()) ? '✓ Checksum matches' : '✗ Checksum does NOT match')
          setHashes(lines.join('\n'))
        })}>Compute {file ? 'file' : 'text'} hashes</button>
        <Output value={hashes} />
      </Panel>
      <Panel title="Password generator" note="Uses the system's secure random generator">
        <label className="muted small">Length: {length}<input type="range" min={12} max={64} value={length} onChange={(event) => setLength(Number(event.target.value))} style={{ width: '100%' }} /></label>
        <label className="muted small"><input type="checkbox" checked={symbols} onChange={(event) => setSymbols(event.target.checked)} /> Include symbols</label>
        <button className="primary small" onClick={() => setPassword(generatePassword(length, symbols))}>Generate</button>
        {password.value && <><Output value={password.value} /><Strength bits={password.bits} /></>}
        <Secret label="Check the strength of a password" value={probe} set={setProbe} />
        {probe && <Strength bits={estimateBits(probe)} />}
      </Panel>
    </div>}

    {tab === 'audit' && <>
      <Panel title="Weak cryptography audit" note={`${cryptoRules.length} local detectors over pasted code or your imported workspace files`}>
        <Area label="Paste code or configuration (leave empty to scan workspace files)" value={code} set={setCode} rows={7} />
        <button className="primary small" disabled={!code.trim() && !files.length} onClick={() => setHits(code.trim() ? auditCrypto(code) : files.flatMap((item) => auditCrypto(item.text, item.path)))}><ScanSearch size={14} /> Audit {code.trim() ? 'pasted code' : `${files.length} workspace files`}</button>
      </Panel>
      {hits && <Panel title={`${hits.length} issue${hits.length === 1 ? '' : 's'}`} note={`${counts('High')} high · ${counts('Medium')} medium. Pattern matches need human review.`}>
        {hits.length > 0 && <div className="detail-actions">
          <button className="primary small" onClick={() => onAsk(`Fix these cryptography issues. For each: explain the risk, give corrected code, and a test. Plan safe migration of already-encrypted or hashed data.\n\n${hits.slice(0, 30).map((hit) => `- [${hit.rule.severity}] ${hit.rule.label} at ${hit.file}:${hit.line}`).join('\n')}`)}><Sparkles size={14} /> Fix with AI</button>
          <button className="secondary-button" onClick={() => onAddFindings(hits.map((hit) => ({ id: uid('C'), title: hit.rule.label, path: `${hit.file}:${hit.line}`, severity: hit.rule.severity, category: 'Cryptographic failure', detail: `Matched the ${hit.rule.label} detector on line ${hit.line}.`, fix: hit.rule.fix, status: 'todo' })))}><Plus size={14} /> Add to findings</button>
        </div>}
        <div className="table-scroll"><table className="data-table"><tbody>{hits.slice(0, 200).map((hit, index) => <tr key={index}><td><strong>{hit.rule.label}</strong><div className="small muted">{hit.rule.fix}</div></td><td>{hit.rule.severity}</td><td className="mono truncate">{hit.file}:{hit.line}<div className="muted truncate">{hit.snippet}</div></td></tr>)}</tbody></table></div>
      </Panel>}
    </>}

    {tab === 'vault' && <Panel title="Encrypted backup" note="Move findings, runs, artifacts, board progress, and preferences between devices">
      <Secret label="Backup passphrase (12+ characters)" value={pass} set={setPass} />{pass && <Strength bits={estimateBits(pass)} />}
      <div className="detail-actions"><button className="primary small" disabled={busy || pass.length < 12} onClick={backup}><Download size={14} /> Download encrypted backup</button></div>
      <input className="field" type="file" accept=".omni" aria-label="Backup file to restore" onChange={(event) => setFile(event.target.files?.[0] || null)} />
      <div className="detail-actions"><button className="secondary-button" disabled={busy || !pass || !file} onClick={restore}><Unlock size={14} /> Restore backup</button></div>
      <Output value={out} />
    </Panel>}

    {tab === 'ai' && <div className="tool-grid">{tools.filter((tool) => tool.category === 'crypto').map((tool) => <button key={tool.key} className="tool-card cat-crypto" onClick={() => onOpenTool(tool.key)}>
      <span className="tool-top"><span className="tool-badge"><Lock size={15} /></span></span><strong>{tool.title}</strong><span>{tool.desc}</span><em>{tool.action} →</em>
    </button>)}</div>}
  </div>
}
