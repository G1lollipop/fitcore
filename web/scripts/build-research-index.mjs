// Builds web/research-index/ from a copy of the knowledge base (the rows of rag_kb_chunks).
//
//   node scripts/build-research-index.mjs <rag_kb_chunks.jsonl> [out-dir]
//   node scripts/build-research-index.mjs --download <rag_kb_chunks.jsonl>
//   node scripts/build-research-index.mjs --add <more.jsonl> <rag_kb_chunks.jsonl> [out-dir]
//   node scripts/build-research-index.mjs --titles     (only titles.json, links.json and bylines.json, for the works already in the index)
//
// --add takes rows that are not in the database, from rag/scripts/embed_step.py.
// Works that are in the index already keep their places, and new ones come after them.
// --download first saves the rows to that file. It only reads from Supabase and needs
// NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (node --env-file=.env.local ...).
// Nothing here calls a model: the stored vectors are used.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'
import { bylineOf, mayShip, titleOf } from './credit-lines.mjs'

const DIM = 768
const webDir = join(dirname(fileURLToPath(import.meta.url)), '..')
const ragData = join(webDir, '..', 'rag', 'data')

const readCredits = (...path) => JSON.parse(readFileSync(join(ragData, ...path), 'utf8'))
/** Title, authors, licence and link of every work, from its publisher's record (rag/scripts/fetch_credits.py). */
const stored = readCredits('credits.json')
/** The same for the works that come with --add (docs/kb-expansion.md). */
const credits = { ...readCredits('kb_expansion', 'credits.json'), ...stored }

/** Works with no use for this app, and why. They stay in the knowledge base and are only not shipped. */
const offTopic = JSON.parse(readFileSync(join(ragData, 'index_exclude.json'), 'utf8'))

/**
 * Passages that hold no findings, such as lists of references, and why. Each was read before it
 * was put here. They are named by work, number and SHA-256 of the stored text.
 */
const noFindings = JSON.parse(readFileSync(join(ragData, 'passages_exclude.json'), 'utf8'))

/** What the coach calls each work, by the file name it is stored under. */
const writeTitles = (dir, sources) =>
  writeFileSync(
    join(dir, 'titles.json'),
    JSON.stringify(Object.fromEntries(sources.map((s) => [s, titleOf(credits[s])])), null, 1) + '\n'
  )

/**
 * Where each work can be read, and whose it is under which licence, for the sources under an
 * answer. Every work of the database, not only those in the index: the RAG service finds the others too.
 */
const writeLinks = (dir, sources) => {
  const works = [...new Set([...Object.keys(stored), ...sources])]
  const write = (name, valueOf) =>
    writeFileSync(
      join(dir, name),
      JSON.stringify(
        Object.fromEntries(works.map((s) => [s, valueOf(credits[s])]).filter(([, value]) => value)),
        null,
        1
      ) + '\n'
    )
  write('links.json', ({ url }) => /^https:\/\//.test(url ?? '') && url)
  write('bylines.json', bylineOf)
}

/** The works of the index that is there now, in their order. */
const sourcesNow = () =>
  JSON.parse(gunzipSync(readFileSync(join(webDir, 'research-index', 'passages.json.gz'))).toString('utf8')).sources

const args = process.argv.slice(2)
if (args[0] === '--titles') {
  const dir = join(webDir, 'research-index')
  const sources = sourcesNow()
  writeTitles(dir, sources)
  writeLinks(dir, sources)
  process.exit()
}
const added = args[0] === '--add' && args.splice(0, 2)[1]
const download = args[0] === '--download' && args.shift()
const [rowsFile, outDir = join(webDir, 'research-index')] = args
if (!rowsFile) throw new Error('Usage: build-research-index.mjs [--add <more.jsonl>] [--download] <rag_kb_chunks.jsonl> [out-dir]')

if (download) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  const page = 200
  const lines = []
  for (;;) {
    const url = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/rag_kb_chunks?select=*&order=source,chunk_index&offset=${lines.length}&limit=${page}`
    const response = await fetch(url, { headers: { apikey: key } })
    if (!response.ok) throw new Error(`Supabase answered ${response.status}`)
    const rows = await response.json()
    lines.push(...rows.map((row) => JSON.stringify(row)))
    if (rows.length < page) break
  }
  writeFileSync(rowsFile, lines.join('\n') + '\n')
}

const readRows = (file) => readFileSync(file, 'utf8').trimEnd().split('\n').map((line) => JSON.parse(line))
const inDatabase = readRows(rowsFile)
const more = added ? readRows(added) : []
const twice = more.find((row) => inDatabase.some((r) => r.source === row.source))
if (twice) throw new Error(`In both files: ${twice.source}`)
const places = new Map(sourcesNow().map((s, i) => [s, i]))
const place = ({ source }) => places.get(source) ?? places.size
const all = [...inDatabase, ...more].sort((a, b) => place(a) - place(b))
const works = [...new Set(all.map((r) => r.source))]
const uncredited = works.filter((s) => !credits[s])
if (uncredited.length) throw new Error(`Not in rag/data/credits.json: ${uncredited.join(', ')}`)
// A misspelled name would ship the work without a word.
const unknown = Object.keys(offTopic).filter((s) => !works.includes(s))
if (unknown.length) throw new Error(`In rag/data/index_exclude.json but not in the rows: ${unknown.join(', ')}`)
// Passages that were split or written anew have to be read again before any of them is left out.
const skipped = new Set()
for (const { source, passages } of noFindings) {
  for (const [at, sha256] of Object.entries(passages)) {
    const row = all.find((r) => r.source === source && r.chunk_index === Number(at))
    if (!row || createHash('sha256').update(row.content).digest('hex') !== sha256)
      throw new Error(`In rag/data/passages_exclude.json but not in the rows with this text: ${source} ${at}`)
    skipped.add(row)
  }
}
const emptied = works.filter((s) => all.every((r) => r.source !== s || skipped.has(r)))
if (emptied.length) throw new Error(`No passage left, so name it in index_exclude.json: ${emptied.join(', ')}`)
const keepAll = process.env.INDEX_ALL_LICENSES === '1' // For comparisons only, never to commit.
const rows = all.filter((r) => keepAll || (mayShip(credits[r.source]) && !offTopic[r.source] && !skipped.has(r)))
const sources = [...new Set(rows.map((r) => r.source))]
const leftOut = works.filter((s) => !sources.includes(s))
const leftOutFor = {
  license: leftOut.filter((s) => !mayShip(credits[s])),
  topic: leftOut.filter((s) => mayShip(credits[s])),
}

/** The first passage starts with the file's own header, which can name the wrong licence. */
const withLicense = ({ source, content }) =>
  content.replace(/^(Title: .*\s+Source URL: .*\s+License: )(.*?)(\r?)$/m, (header, before, stated, end) =>
    credits[source].license.startsWith(stated) ? header : before + credits[source].license + end
  )

const vectors = new Int16Array(rows.length * DIM)
const seenIn = new Map()
const passages = rows.map((row, i) => {
  const vector = JSON.parse(row.embedding)
  if (vector.length !== DIM) throw new Error(`${row.id}: ${vector.length} values`)
  const scale = 32767 / Math.max(...vector.map(Math.abs))
  vector.forEach((x, d) => (vectors[i * DIM + d] = Math.round(x * scale)))
  const text = withLicense(row)
  const words = text.split(/\s+/).filter(Boolean)
  const times = new Map()
  for (const word of words) times.set(word, (times.get(word) ?? 0) + 1)
  for (const [word, n] of times) {
    const seen = seenIn.get(word) ?? { passages: 0, last: 0, entries: [] }
    seen.entries.push(n > 1 ? `${i - seen.last}:${n}` : `${i - seen.last}`)
    seen.passages++
    seen.last = i
    seenIn.set(word, seen)
  }
  return [row.id, sources.indexOf(row.source), words.length, text]
})
let idfSum = 0
for (const { passages: n } of seenIn.values()) idfSum += Math.log(rows.length - n + 0.5) - Math.log(n + 0.5)

mkdirSync(outDir, { recursive: true })
const words = [...seenIn].map(([word, { entries }]) => `\n${word}\t${entries.join(' ')}`).join('')
const json = JSON.stringify({
  model: 'gemini-embedding-001',
  vectorsSha256: createHash('sha256').update(vectors).digest('hex'),
  sources, 
  averageIdf: idfSum / seenIn.size,
  words,
  passages,
})
writeFileSync(join(outDir, 'passages.json.gz'), gzipSync(json, { level: 9 }))
writeFileSync(join(outDir, 'vectors.bin'), vectors)
writeTitles(outDir, sources)
writeLinks(outDir, sources)

const line = (s) => {
  const { title, authors, year, url, license, license_url } = credits[s]
  // A page has no year.
  return `- ${authors.join(', ')}. [${title.replace(/[[\]]/g, '')}](${url})${year ? ` (${year})` : ''}. [${license}](${license_url}). \`${s}\``
}
writeFileSync(
  join(outDir, 'SOURCES.md'),
  `# Sources of the research index

Generated by \`scripts/build-research-index.mjs\`. \`passages.json.gz\` holds the text of these
${sources.length} works. Changes made: the text was extracted from the published pages and
split into ${rows.length} passages, without ${skipped.size} that hold no findings (lists of references, letters between
reviewers and authors, plans, a blank questionnaire; see \`rag/data/passages_exclude.json\`). Each work is used under the licence named beside it. Titles, authors and licences are those of the publishers' records.
None of the authors and publishers endorses this app.

* **CC BY** asks for the names, the link and the licence below.
* **NC** in a licence: only for non-commercial use. FitCore is free, without ads or income. Who uses these passages elsewhere has to keep to that too.
* **SA** in a licence: passages of the work stay under the same licence. They do not come under the licence of the code.
* **Public domain (US government)**: free to use, with credit to the publisher.

## Works

${sources.map(line).join('\n')}

## Left out

These ${leftOutFor.license.length} works are in the RAG service's database but not here, because their licence does not
allow changed versions.

${leftOutFor.license.map(line).join('\n')}

These ${leftOutFor.topic.length} are not here because they are of no use to this app.

${leftOutFor.topic.map((s) => `${line(s)}: ${offTopic[s]}`).join('\n')}
`
)
console.info(`${rows.length} passages from ${sources.length} sources; left out ${leftOut.length} sources and ${skipped.size} passages without findings`)
