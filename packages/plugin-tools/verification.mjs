import {createPublicKey,verify} from 'node:crypto'

export const DOMAIN=Buffer.from('wonderland-wplug-signature-v1\0','utf8')
export const fail=(code,message)=>{throw Object.assign(new Error(message),{code})}
const integrations = new Set(['theme.followHost', 'theme.provider', 'workspace.sidebar', 'ui.shell', 'ui.override'])
const validId = value => typeof value === 'string' && /^[a-z][a-z0-9_-]{0,63}$/.test(value)
const invalidOverride = () => fail('INVALID_MANIFEST', 'Invalid UI override declaration.')

// Match Rust semver precedence, including numeric pre-release identifiers and ignoring build metadata.
function versionParts(value) {
  const match = typeof value === 'string' && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([\w-]+(?:\.[\w-]+)*))?(?:\+[\w-]+(?:\.[\w-]+)*)?$/.exec(value)
  if (!match || value.includes('_')) invalidOverride()
  const core = match.slice(1, 4)
  const pre = match[4]?.split('.') ?? []
  if (core.some(part => part.length > 20 || BigInt(part) > 18446744073709551615n) ||
      pre.some(part => /^0\d+$/.test(part))) invalidOverride()
  return [...core, ...pre]
}

function isIncreasing(min, max) {
  const left = versionParts(min), right = versionParts(max)
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const a = left[i], b = right[i]
    if (a === b) continue
    if (a === undefined) return i !== 3
    if (b === undefined) return i === 3
    const numericA = /^\d+$/.test(a), numericB = /^\d+$/.test(b)
    if (numericA !== numericB) return numericA
    if (numericA && a.length !== b.length) return a.length < b.length
    return a < b
  }
  return false
}

export function validateUiIntegrations(ui, pluginId) {
  if (ui == null) return
  const requested = ui.integrations === undefined ? [] : ui.integrations
  if (!Array.isArray(requested) || new Set(requested).size !== requested.length ||
      requested.some(value => !integrations.has(value))) {
    fail('INVALID_MANIFEST', 'Unknown or duplicate UI integration.')
  }
  if (requested.some(name => ['theme.provider', 'ui.shell', 'ui.override'].includes(name)) && (!Array.isArray(ui.contributions) ||
      ui.contributions.filter(item => item?.kind === 'activity').length !== 1)) {
    fail('INVALID_MANIFEST', 'UI providers require exactly one primary activity.')
  }
  const overrides = ui.overrides === undefined ? [] : ui.overrides
  if (!Array.isArray(overrides) || overrides.length > 32 || requested.includes('ui.override') !== (overrides.length > 0)) invalidOverride()
  const targets = new Set()
  for (const target of overrides) {
    if (!target || typeof target !== 'object' || Object.keys(target).length !== 5 ||
        !validId(target.pluginId) || target.pluginId === pluginId || target.pluginId === 'core' ||
        !validId(target.contributionId) || !isIncreasing(target.minVersion, target.maxVersionExclusive)) invalidOverride()
    const key = target.pluginId + '/' + target.contributionId
    const methods = target.methods
    if (targets.has(key) || !Array.isArray(methods) || !methods.length || methods.length > 64 ||
        new Set(methods).size !== methods.length || methods.some(method =>
          typeof method !== 'string' || method.length > 128 || method.startsWith('core.') ||
          !/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*$/.test(method))) invalidOverride()
    targets.add(key)
  }
}

export function verifySignature(checksums,bytes){
  let value,raw
  try{if(bytes.length>4096)throw Error();raw=new TextDecoder('utf-8',{fatal:true}).decode(bytes);value=JSON.parse(raw)}catch{fail('INVALID_PACKAGE_SIGNATURE','Malformed package signature.')}
  if(!value||typeof value!=='object'||Array.isArray(value))fail('INVALID_PACKAGE_SIGNATURE','Invalid package signature fields.')
  if(Object.keys(value).sort().join(',')!=='algorithm,publicKey,schemaVersion,signature'||!Number.isInteger(value.schemaVersion)||value.schemaVersion<0||value.schemaVersion>0xffffffff||[value.algorithm,value.publicKey,value.signature].some(v=>typeof v!=='string'))fail('INVALID_PACKAGE_SIGNATURE','Invalid package signature fields.')
  // Match Rust's strict struct decoding: four unique fields, a u32 integer
  // token, and string values. JSON.parse alone silently accepts duplicate keys.
  const entries=[...raw.matchAll(/[{,]\s*("(?:[^"\\]|\\.)*")\s*:\s*("(?:[^"\\]|\\.)*"|(?:0|[1-9]\d*))(?=\s*[,}])/g)]
  if(entries.length!==4||new Set(entries.map(e=>JSON.parse(e[1]))).size!==4)fail('INVALID_PACKAGE_SIGNATURE','Duplicate or invalid package signature fields.')
  if(value.schemaVersion!==1||value.algorithm!=='ed25519')fail('UNSUPPORTED_PACKAGE_SIGNATURE','Unsupported package signature format.')
  if(!/^[a-f0-9]{64}$/.test(value.publicKey)||!/^[a-f0-9]{128}$/.test(value.signature))fail('INVALID_PACKAGE_SIGNATURE','Invalid package signature fields.')
  const key=createPublicKey({key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),Buffer.from(value.publicKey,'hex')]),format:'der',type:'spki'})
  if(!verify(null,Buffer.concat([DOMAIN,checksums]),key,Buffer.from(value.signature,'hex')))fail('INVALID_PACKAGE_SIGNATURE','Package content signature does not match.')
  return value
}
