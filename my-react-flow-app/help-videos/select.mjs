import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { lessons } from './lessons.mjs'
export { lessons }
export const hintTiming = { visibleFrom: 0.16, fadeAt: 3.2, hiddenAt: 3.48 }

export function timeline(nl, en, lesson = lessons.select) {
  const times = [0]
  let frames = 0
  for (const [i, minimum] of (lesson.shots ?? [3.6, 4.4, 4.4, 3.6]).entries()) {
    const step = Math.max(nl[i] + 0.5, en[i] + 0.7)
    if (!Number.isFinite(step) || Math.min(nl[i], en[i]) <= 0) throw Error('Ongeldige spraakduur')
    frames += Math.max(Math.round(minimum * 25), Math.ceil(step * 25))
    times.push(frames / 25)
  }
  times.push(times.at(-1) + 2)
  if (times.at(-1) > 60) throw Error('De video duurt langer dan 60 seconden')
  return times
}

export function subtitles(lang, times, durations, lesson = lessons.select) {
  const stamp = t => '00:00:' + t.toFixed(3).padStart(6, '0')
  return 'WEBVTT\n\n' + lesson[lang].lines.map((line, i) => {
    const start = times[i] + 0.2
    const end = start + Math.max(durations[i] + 0.1, Math.ceil(line.length / 17 * 100) / 100)
    if (end > times[i + 1]) throw Error('Ondertitel valt buiten de stap')
    return stamp(start) + ' --> ' + stamp(end) + '\n' + line + '\n'
  }).join('\n')
}

export function transcript(lang, lesson = lessons.select, draft = false) {
  const { title, lines, hint } = lesson[lang]
  const intro = hint && lang === 'nl'
  const heading = intro ? [title, '', lines[0]] : [title]
  const steps = intro ? [hint, ...lines.slice(1)] : lines
  const note = lang === 'nl' ? 'De stem is gemaakt met AI.' : 'The voice was generated with AI.'
  const body = steps.map((line, i) => (lesson.shots ? '' : (i + 1) + '. ') + line.replace('\n', ' '))
  return [...heading, '', ...body, ...(draft ? [] : ['', note]), ''].join('\n')
}

export function changes(previous, current) {
  return Object.keys(current).filter(path => previous[path] !== current[path])
}

const root = 'test-results/help-videos'
const cache = '../.cache/help-videos/speech'
export const narrators = {
  nl: { model: 'microsoft/mai-voice-2.1', voice: 'nl-NL-Sander:MAI-Voice-2.1', tempo: 1.07, usdPerMillion: 22 },
  en: { model: 'elevenlabs/eleven-multilingual-v2', voice: 'lily', tempo: 0.95, usdPerMillion: 80 },
}
const hash = data => createHash('sha256').update(data).digest('hex')
const probe = path => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', path]))

export function lineTempo(lesson, lang, i) {
  return lesson[lang].tempo?.[i] ?? narrators[lang].tempo
}

async function speech(lang, lesson) {
  const { model, voice } = narrators[lang]
  const files = []
  let characters = 0
  const { lines, spoken } = lesson[lang]
  for (const [i, line] of lines.entries()) {
    const input = spoken?.[i] ?? line.replace('\n', ' ')
    const body = JSON.stringify({ model, voice, input, response_format: 'mp3' })
    const name = lang + '-' + hash(body).slice(0, 16) + '.mp3'
    const file = cache + '/' + name
    const sample = root + '/speech/' + name
    if (!existsSync(file) && existsSync(sample)) copyFileSync(sample, file)
    if (!existsSync(file)) {
      const key = process.env.OPENROUTER_CODEX_KEY
      if (!key || !process.argv.includes('--speak')) throw Error('Ontbrekende spraak voor ' + name + '. Gebruik --speak en OPENROUTER_CODEX_KEY voor betaalde spraak.')
      const response = await fetch('https://openrouter.ai/api/v1/audio/speech', {
        method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(60000),
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      })
      if (!response.ok) throw Error('OpenRouter gaf HTTP ' + response.status)
      writeFileSync(file + '.tmp', new Uint8Array(await response.arrayBuffer()))
      if (probe(file + '.tmp').format.format_name !== 'mp3') throw Error('Geen MP3 voor ' + name)
      renameSync(file + '.tmp', file)
      characters += input.length
    }
    files.push(file)
  }
  const durations = files.map((path, i) => Number(probe(path).format.duration) / lineTempo(lesson, lang, i))
  return { files, durations, characters }
}

async function prepare(lesson, draft) {
  mkdirSync(cache, { recursive: true })
  if (draft) {
    const captions = { files: [], durations: lesson.shots?.map(t => t - 1) ?? [3, 3.8, 3.8, 3] }
    return { nl: captions, en: captions, times: timeline(captions.durations, captions.durations, lesson), estimatedUSD: 0 }
  }
  const nl = await speech('nl', lesson)
  const en = await speech('en', lesson)
  const times = timeline(nl.durations, en.durations, lesson)
  const estimatedUSD = (nl.characters * narrators.nl.usdPerMillion + en.characters * narrators.en.usdPerMillion) / 1e6
  console.log({ times, estimatedUSD })
  return { nl, en, times, estimatedUSD }
}

function ffmpeg(...args) {
  const run = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-nostdin', ...args], { encoding: 'utf8' })
  if (run.status !== 0) throw run.error ?? Error(run.stderr)
  return run.stderr
}

function record(dir, times) {
  const raw = dir + '/raw'
  const env = { ...process.env, E2E_FEATURES: 'help-videos/select.feature', HELP_VIDEO_TIMES: JSON.stringify(times) }
  delete env.OPENROUTER_CODEX_KEY
  execFileSync('npm', ['run', 'test:e2e', '--', '--', '-g', 'Record the requested manual topics in the music workspace',
    '--project=chromium', '--workers=1', '--no-deps', '--output=' + raw], { env, stdio: 'inherit' })
  return recording(raw)
}

function recording(raw) {
  const videos = readdirSync(raw, { recursive: true }).filter(f => f.endsWith('.webm'))
  if (videos.length !== 1) throw Error('Verwacht precies één opname')
  const file = raw + '/' + videos[0]
  const log = ffmpeg('-i', file, '-vf', 'crop=32:32:8:1390,blackdetect=d=0.3', '-f', 'null', '-')
  const markers = [...log.matchAll(/black_start:([\d.]+) black_end:([\d.]+)/g)]
  return { file, markers, duration: Number(probe(file).format.duration) }
}

function edit(dir, id, times, { file, markers, duration }) {
  const [, press, touch, release] = times
  const end = times.at(-1)
  const start = Number(markers.shift()?.[2])
  if (!Number.isFinite(start) || duration < start + end) throw Error('Aanloop of eindbeeld ontbreekt: ' + id)
  if (id === 'select') {
    const [_, down, up] = markers.shift() ?? []
    if (!(Math.abs(down - start - press) < 0.2 && Math.abs(up - start - release - 0.45) < 0.2))
      throw Error('Selectie niet synchroon')
  }

  const ease = (at, seconds = 0.88) => '(1-cos(PI*clip((it-' + at + ')/' + seconds + ',0,1)))/2'
  const zoom = '1.26+0.12*(' + ease(touch + 0.8) + '-' + ease(release + 2.8) + ')'
  let camera = 'crop=2032:974:270:304,scale=1728:828'
  if (id === 'screen-map') {
    const wiki = ease(times[3] + 0.85)
    const drag = ease(times[4] - 0.4, 1.4)
    const menu = '(' + ease(times[4] + 4.5) + '-' + ease(times[5] + 0.95) + ')'
    const search = ease(times[6] - 1, 1.4)
    const wide = ease(times[7] - 1.2, 1.2)
    const help = ease(times[7] + 0.8, 1.2)
    const focus = `1.06+0.06*${ease(0, 5)}+0.36*${wiki}+0.52*${search}-${wide}+0.64*${help}`
    const x = `(0.5-0.5*${wiki}+${drag}-${search}+${help})`
    const y = `(0.5-0.5*${wiki}+0.58*${menu}+${help})`
    camera = `zoompan=z='${focus}':x='(iw-iw/zoom)*${x}':y='(ih-ih/zoom)*${y}':d=1:s=1728x972:fps=25,crop=1728:828:0:'144*${y.replaceAll('it-', 't-')}'`
  }
  if (id === 'select') camera = "zoompan=z='" + zoom + "':x='1286-iw/zoom/2':y='744-ih/zoom/2':d=1:s=1728x972:fps=25,crop=1728:828:0:46"
  if (id.startsWith('find-')) {
    const focus = (id === 'find-box' ? '1+0.66' : '1.11+0.99') + '*(' + ease(press - 1) + '-' + ease(touch + 1.4) + ')'
    camera = "zoompan=z='" + focus + "':x=0:y=0:d=1:s=1728x972:fps=25,crop=1728:828:0:0"
  }
  if (id === 'layout-rows-columns' || id === 'undo') {
    const focus = '1.26+0.27*(' + ease(press + 2.4) + '-' + ease(touch + 0.35) + ')'
    camera = "pad=2560:1504:0:0:white,zoompan=z='" + focus + "':x='iw-iw/zoom':y='ih-ih/zoom':d=1:s=1728x1016:fps=25,crop=1728:828:0:188"
  }
  if (id === 'wiki-format') camera = "zoompan=z='1.11+0.99*" + ease(press - 1) + "':x=0:y=0:d=1:s=1728x972:fps=25,crop=1728:828:0:0"
  ffmpeg('-ss', String(start), '-i', file, '-t', String(end), '-vf',
    camera + ',pad=1920:1080:96:150:white',
    '-c:v', 'libx264', '-crf', '0', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-an', dir + '/picture.mp4')
  return start
}

const cloud = '../knowledge-cloud/cloud.template.html'

async function artwork(dir, topics) {
  const font = '../.cache/help-videos/montserrat.woff2'
  if (!existsSync(font)) {
    const response = await fetch('https://fonts.gstatic.com/s/montserrat/v31/JTUSjIg1_i6t8kCHKm459WlhyyTh89Y.woff2')
    if (!response.ok) throw Error('Montserrat is niet beschikbaar')
    writeFileSync(font, new Uint8Array(await response.arrayBuffer()))
  }
  const mark = readFileSync(cloud, 'utf8').match(/<svg class="mark".*?<\/svg>/)[0]
  const html = dir + '/frame.html'
  writeFileSync(html, `<!doctype html><meta charset="utf-8"><style>
    @font-face{font-family:Montserrat;src:url("${pathToFileURL(font)}");font-weight:100 900}
    body{margin:0;font:550 30px Montserrat;color:#293445;--ink:#f3f4f8;--logo-hex:#1f2937}
    main{height:1080px;background:radial-gradient(ellipse at 95% 0,#fffaf3,transparent 55%),
      linear-gradient(138deg,#f7f9fc,#e6ebf3);
      clip-path:path(evenodd,"M0 0H1920V1080H0Z M126 150H1794Q1824 150 1824 180V948Q1824 978 1794 978H126Q96 978 96 948V180Q96 150 126 150Z")}
    header{margin:0 96px;height:150px;display:flex;align-items:center;letter-spacing:-.02em}
    .mark{width:58px;margin-left:-5px;margin-right:12px}
    b{font-size:30px;font-weight:900;color:#141a2a;letter-spacing:.02em;margin-right:auto}
    section{margin:0 96px;height:828px;border-radius:30px;background:white;
      box-shadow:0 32px 66px -24px #22365236,0 6px 16px -6px #22365218,0 0 0 1px #28324f0a}
    aside{display:flex;align-items:center;height:72px;color:#4a5570;font-size:27px;letter-spacing:-.015em}
    aside:before{content:"";width:15px;height:15px;border-radius:50%;margin:0 28px;
      background:#ec9e29;box-shadow:0 0 0 10px #f2a93b28}
  </style><main><header>${mark}<b>DEMAND</b><span></span></header><section></section></main><aside></aside>`)
  const { chromium } = await import('playwright')
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1152 } })
    await page.goto(pathToFileURL(html).href)
    for (const [lang, topic] of Object.entries(topics)) {
      await page.locator('span').evaluate((el, text) => el.textContent = text, topic.title)
      await page.locator('aside').evaluate((el, text) => el.textContent = text, topic.hint ?? '')
      await page.evaluate(async () => { await document.fonts.ready })
      await page.locator('main').screenshot({ omitBackground: true, path: dir + '/frame-' + lang + '.png' })
      if (topic.hint) await page.screenshot({ omitBackground: true, path: dir + '/hint-' + lang + '.png',
        clip: { x: 0, y: 1080, width: 510, height: 72 } })
    }
  } finally {
    await browser.close()
  }
}

export function validateExport(streams, duration, end, draft = false) {
  const [video, audio] = streams
  const captions = streams.at(-1)
  if (duration > 60 || Math.abs(duration - end) > 0.05 || video.width !== 1920 || video.height !== 1080 ||
    captions?.codec_name !== 'mov_text' || Number(captions.duration) > duration ||
    video.codec_name !== 'h264' || (!draft && (audio?.codec_name !== 'aac' || Math.abs(Number(audio.duration) - end) > 0.05)))
    throw Error('Ongeldige export')
}

function render(dir, lang, { files, durations }, times, id) {
  const lesson = lessons[id]
  const path = dir + '/' + id + '-' + lang
  const end = times.at(-1)
  const draft = !files.length
  const language = lang === 'nl' ? 'nld' : 'eng'
  writeFileSync(path + '.vtt', subtitles(lang, times, durations, lesson))
  const filters = files.map((_, i) =>
    '[' + (i + 1) + ':a]atempo=' + lineTempo(lesson, lang, i) + ',asetpts=N/SR/TB,adelay=' + Math.round((times[i] + 0.2) * 1000) + ':all=1[a' + i + ']')
  if (!draft) filters.push(files.map((_, i) => '[a' + i + ']').join('') + 'amix=inputs=' + files.length + ':normalize=0,apad=whole_dur=' + end +
    ',loudnorm=I=-16:TP=-2:LRA=7:offset=1[a]')
  // Align the hint dot with the pointer at (240, 256) in the opening crop.
  const hint = lesson[lang].hint
  const { visibleFrom, fadeAt, hiddenAt } = hintTiming
  filters.push(`[0:v][${files.length + 2}:v]overlay[frame]`)
  if (hint) filters.push(
    `[${files.length + 3}:v]format=rgba,fade=in:d=${visibleFrom}:alpha=1,fade=out:st=${fadeAt}:d=${hiddenAt - fadeAt}:alpha=1[hint]`,
    '[frame][hint]overlay=x=204:y=220:eof_action=pass[video]')
  ffmpeg('-i', dir + '/picture.mp4', ...files.flatMap(f => ['-i', f]),
    '-i', path + '.vtt', '-i', dir + '/frame-' + lang + '.png',
    ...(hint ? ['-loop', '1', '-framerate', '25', '-t', String(hiddenAt + 0.04), '-i', dir + '/hint-' + lang + '.png'] : []),
    '-filter_complex', filters.join(';'), '-map', hint ? '[video]' : '[frame]',
    ...(draft ? [] : ['-map', '[a]']), '-map', (files.length + 1) + ':s',
    '-c:s', 'mov_text', '-disposition:s', draft ? 'default' : '0', '-metadata:s:s', 'language=' + language,
    '-metadata:s:a', 'language=' + language,
    '-c:v', 'libx264', '-crf', '14', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '96k', '-ar', '48000', '-ac', '1', '-t', String(end), '-movflags', '+faststart', path + '.mp4')
  const { streams, format } = probe(path + '.mp4')
  const duration = Number(format.duration)
  validateExport(streams, duration, end, draft)
  writeFileSync(path + '.txt', transcript(lang, lesson, draft))
  const result = { path, duration, bytes: Number(format.size), durations, draft }
  if (draft) return result
  const log = ffmpeg('-i', path + '.mp4', '-vn', '-af', 'loudnorm=print_format=json', '-f', 'null', '-')
  const level = JSON.parse(log.slice(log.lastIndexOf('{'), log.lastIndexOf('}') + 1))
  const lufs = Number(level.input_i)
  const peak = Number(level.input_tp)
  if (!(peak < -1 && Math.abs(lufs + 16) < 2)) throw Error('Controleer volume ' + lang + ' ' + lufs + ' LUFS, ' + peak + ' dBTP')
  return { ...result, lufs, peak }
}

const media = 'public/help-media'
const index = media + '/index.json'
const catalog = () => existsSync(index) ? JSON.parse(readFileSync(index)) : {}

function stage(id, nl, en, take) {
  const entries = catalog()
  const previous = entries[id]?.version
  const version = hash(Buffer.concat([nl, en].map(clip => readFileSync(clip.path + '.mp4')))).slice(0, 12)
  const folder = media + '/' + id + '/' + version
  mkdirSync(folder, { recursive: true })
  const entry = { version, draft: nl.draft, seconds: Math.round(nl.duration) }
  for (const [lang, clip] of Object.entries({ nl, en })) {
    for (const ext of ['.mp4', '.vtt', '.txt']) copyFileSync(clip.path + ext, folder + '/' + lang + ext)
    ffmpeg('-y', '-ss', '0.8', '-i', clip.path + '.mp4', '-frames:v', '1', '-vf', 'scale=1280:720', '-q:v', '2', folder + '/' + lang + '.jpg')
    entry[lang] = readFileSync(clip.path + '.txt', 'utf8')
  }
  writeFileSync(index + '.tmp', JSON.stringify({ ...entries, [id]: entry }, null, 2) + '\n')
  renameSync(index + '.tmp', index)
  const old = media + '/' + id + '/' + previous
  if (previous !== version && /^[a-f0-9]{12}$/.test(previous) && existsSync(old))
    renameSync(old, take + '/previous-' + previous)
}

function sources(id) {
  const paths = [cloud, 'help-videos/select.mjs', 'help-videos/select.feature', 'e2e/steps/help-video.steps.ts',
    'playwright.config.ts', 'src/App.jsx', 'src/components/CustomNode.jsx', 'src/App.css', 'src/index.css', 'src/help/manual.js']
  if (id === 'layout-rows-columns') paths.push('src/components/SelectionLayoutToolbar.jsx')
  if (id === 'undo') paths.push('src/components/UndoToolbar.jsx')
  if (id === 'concept-copy-paste') paths.push('src/hooks/useGraphClipboard.js')
  if (id.startsWith('find-')) paths.push('src/components/SearchPanel.jsx', 'src/components/SharedDrawer.jsx', 'src/components/FilterRow.jsx')
  if (id === 'wiki-format' || id === 'find-box') paths.push('src/components/DetailPanel.jsx')
  return { ...Object.fromEntries(paths.map(path => [path, hash(readFileSync(path))])), script: hash(JSON.stringify(lessons[id])) }
}

function check(id) {
  const last = root + '/' + id + '.json'
  const entry = catalog()[id]
  const folder = media + '/' + id + '/' + entry?.version
  if (!entry || ['nl', 'en'].some(lang =>
    ['.mp4', '.vtt', '.txt', '.jpg'].some(ext => !existsSync(folder + '/' + lang + ext)))) return 'Ontbreekt'
  if (!existsSync(last)) return 'Nakijken · geen lokaal opnamerapport'
  const { sources: previous } = JSON.parse(readFileSync(last))
  const changed = changes(previous, sources(id))
  if (!changed.length) return entry.draft ? 'Concept met ondertitels' : 'Ongewijzigd sinds opname'
  const action = changed.some(path => !path.startsWith('src/')) ? 'Opnieuw maken' : 'Nakijken'
  return action + ' · ' + changed.join(', ')
}

async function main(commands) {
  const first = ['screen-map', 'find-show-only', 'find-box', 'wiki-format']
  const ids = [...first, ...Object.keys(lessons).filter(id => !first.includes(id))]
  if (commands.includes('--check')) return ids.forEach(id => console.log(id, check(id)))
  if (commands.some(id => !ids.includes(id))) throw Error('Kies --check of ' + ids.join(', '))
  const begin = Date.now()
  const dir = root + '/take-' + begin
  const voices = {}
  const times = {}
  for (const id of ids.filter(id => !commands.length || commands.includes(id))) {
    voices[id] = await prepare(lessons[id], process.argv.includes('--draft'))
    times[id] = voices[id].times
  }
  const take = record(dir, times)
  for (const [id, audio] of Object.entries(voices)) {
    const folder = dir + '/' + id
    mkdirSync(folder, { recursive: true })
    const start = edit(folder, id, audio.times, take)
    await artwork(folder, lessons[id])
    const nl = render(folder, 'nl', audio.nl, audio.times, id)
    const en = render(folder, 'en', audio.en, audio.times, id)
    const report = { dir: folder, narrators, times: audio.times, start, nl, en, estimatedUSD: audio.estimatedUSD }
    const json = JSON.stringify({ ...report, sources: sources(id) }, null, 2) + '\n'
    writeFileSync(folder + '/report.json', json)
    if (!nl.draft) {
      stage(id, nl, en, folder)
      writeFileSync(root + '/' + id + '.json', json)
    }
    console.log(report)
  }
  console.log('Seconden:', (Date.now() - begin) / 1000)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv.slice(2).filter(arg => arg !== '--speak' && arg !== '--draft'))
