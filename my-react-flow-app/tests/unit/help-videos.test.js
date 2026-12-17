import { readFileSync, readdirSync, statSync } from 'node:fs'
import { expect, it } from 'vitest'
import { MANUAL_TABS } from "../../src/help/manual.js"
import { lessons, hintTiming, timeline, subtitles, changes, narrators, lineTempo, transcript, validateExport } from '../../help-videos/select.mjs'

const nl = [2.712, 4.152, 4.152, 3.192].map(t => t / narrators.nl.tempo)
const en = [2.926, 3.239, 3.579, 3.239].map(t => t / narrators.en.tempo)

it('ships only the current bilingual videos and their playback files', () => {
  const root = 'public/help-media'
  const catalog = JSON.parse(readFileSync(root + '/index.json', 'utf8'))
  expect(Object.keys(catalog).sort()).toEqual(Object.keys(lessons).sort())
  for (const [id, clip] of Object.entries(catalog)) {
    expect(clip.draft).toBe(false)
    expect(readdirSync(root + '/' + id)).toEqual([clip.version])
    for (const lang of ['nl', 'en']) {
      const path = `${root}/${id}/${clip.version}/${lang}`
      expect(readFileSync(path + '.txt', 'utf8')).toBe(clip[lang])
      expect(clip[lang]).toBe(transcript(lang, lessons[id]))
      for (const ext of ['.mp4', '.vtt', '.jpg']) expect(statSync(path + ext).size).toBeGreaterThan(0)
    }
  }
})

it('gives Lily at least 0.7 seconds between steps and holds the result for two seconds', () => {
  expect(timeline(nl, en)).toEqual([0, 3.8, 8.2, 12.68, 16.8, 18.8])
  expect(timeline([4.5, 4, 4, 3], [3, 6.5, 4, 3])).toEqual([0, 5, 12.2, 16.92, 20.64, 22.64])
})

it('rejects invalid audio and timelines longer than one minute including the ending', () => {
  expect(() => timeline([NaN, 4, 4, 3], en)).toThrow()
  expect(timeline(nl, [44.78, 3, 3, 3]).at(-1)).toBe(60)
  expect(() => timeline(nl, [44.79, 3, 3, 3])).toThrow(/60/)
})

it('times four readable two-line captions to the shared shots and leaves the ending clear', () => {
  for (const lang of ['nl', 'en']) {
    const times = timeline(nl, en)
    const [header, ...cues] = subtitles(lang, times, lang === 'nl' ? nl : en).trim().split('\n\n')
    expect(header).toBe('WEBVTT')
    expect(cues).toHaveLength(4)
    cues.forEach((cue, i) => {
      const [range, ...lines] = cue.split('\n')
      expect(range).toMatch(/^00:00:\d{2}\.\d{3} --> 00:00:\d{2}\.\d{3}$/)
      const [start, end] = range.split(' --> ').map(t => Number(t.slice(6)))
      expect(start).toBeCloseTo(times[i] + 0.2)
      expect(end).toBeLessThanOrEqual(times[i + 1])
      expect(lines.length).toBeLessThanOrEqual(2)
      expect(lines.join(' ').length / (end - start)).toBeLessThanOrEqual(17)
    })
  }
})

it('lists just the changed sources, including local edits', () => {
  expect(changes({ 'App.css': 'a', 'App.jsx': 'b' }, { 'App.css': 'c', 'App.jsx': 'b' })).toEqual(['App.css'])
})

it('names the task in both spoken openings so playlist viewers can follow without seeing the title', () => {
  const goals = {
    select: [/selecteren/, /select/i],
    'find-show-only': [/filter/, /filter/],
    'relation-connect': [/verbind/, /connect/i],
    'wiki-format': [/vet/, /bold/],
    'find-box': [/titel/, /title/],
    'key-shift-click': [/selectie/, /selection/],
    'move-together': [/verplaats/, /move/],
    'layout-rows-columns': [/rij/, /row/],
    undo: [/Undo/, /Undo/],
    'concept-copy-paste': [/kopieer/, /copy/],
  }
  for (const [id, patterns] of Object.entries(goals)) {
    for (const [i, lang] of ['nl', 'en'].entries()) {
      const { spoken, lines } = lessons[id][lang]
      expect((spoken?.[0] ?? lines[0]).split(/[.!?]/)[0]).toMatch(patterns[i])
    }
  }
})

it('uses Sander for Dutch and keeps the English narrator', () => {
  expect(narrators.nl.voice).toBe('nl-NL-Sander:MAI-Voice-2.1')
  expect(narrators.en).toMatchObject({ model: 'elevenlabs/eleven-multilingual-v2', voice: 'lily' })
})

it('slows the grab and drag instructions without stretching the opening or result', () => {
  for (const id of ['move-together', 'relation-connect']) {
    for (const lang of ['nl', 'en']) {
      const rate = i => lineTempo(lessons[id], lang, i) / narrators[lang].tempo
      expect([rate(0), rate(3)]).toEqual([1, 1])
      expect(rate(1)).toBeLessThan(0.93)
      expect(rate(2)).toBeLessThan(0.93)
    }
  }
})

it('introduces the Dutch task as a statement and keeps the starting point in the steps', () => {
  const captions = subtitles('nl', timeline(nl, en), nl)
  expect(captions.replaceAll('\n', ' ')).toContain('Twee kaarten selecteren doe je als volgt.')
  expect(transcript('nl')).toContain('1. Begin op een lege plek.')
})

it('delivers a Full HD tutorial with audio and captions, rejecting larger exports', () => {
  const video = { codec_name: 'h264', width: 1920, height: 1080 }
  const audio = { codec_name: 'aac', duration: '18' }
  const captions = { codec_name: 'mov_text', duration: '15.68' }
  const check = size => validateExport([{ ...video, ...size }, audio, captions], 18, 18)
  expect(() => check({})).not.toThrow()
  expect(() => check({ width: 2560, height: 1440 })).toThrow()
  expect(() => check({ width: 1922 })).toThrow()
  expect(() => check({ height: 1082 })).toThrow()
})

it('keeps the starting hint readable for three seconds and clears it before the click', () => {
  const { visibleFrom, fadeAt, hiddenAt } = hintTiming
  expect(fadeAt - visibleFrom).toBeGreaterThanOrEqual(3)
  expect(hiddenAt).toBeLessThan(timeline(nl, en)[1])
})

it('times the bilingual welcome tour for the first topic in Help', () => {
  const tour = lessons['screen-map']
  expect(tour.nl.title).toBe('Welkom bij Kennisbaas')
  expect(tour.en.title).toBe('Welcome to Kennisbaas')
  const steps = Array(8).fill(4)
  const times = timeline(steps, steps, tour)
  expect(times.at(-1)).toBeCloseTo(45, 0)
  for (const lang of ['nl', 'en']) {
    expect(subtitles(lang, times, steps, tour).match(/-->/g)).toHaveLength(8)
    expect(transcript(lang, tour)).toContain('Blue Sky')
    expect(transcript(lang, tour)).not.toContain('1. ')
  }
})

it('links each tutorial to an existing topic and times both languages', () => {
  const ids = MANUAL_TABS.flatMap(tab => tab.sections.flatMap(section => section.rows.map(row => row.id)))
  expect(Object.keys(lessons)).toEqual(expect.arrayContaining([
    'find-show-only', 'concept-copy-paste', 'layout-rows-columns', 'undo',
  ]))
  for (const [id, lesson] of Object.entries(lessons)) {
    expect(ids).toContain(id)
    const steps = Array(lesson.shots?.length ?? 4).fill(4)
    const times = timeline(steps, steps, lesson)
    for (const lang of ['nl', 'en']) {
      expect(lesson[lang].lines).toHaveLength(steps.length)
      expect(lesson[lang].title).toBeTruthy()
      const cues = subtitles(lang, times, steps, lesson)
      expect(cues.match(/-->/g)).toHaveLength(steps.length)
      for (const line of lesson[lang].lines) {
        expect(cues).toContain(line)
        expect(line.split('\n').length).toBeLessThanOrEqual(2)
      }
    }
  }
})

it('dictates the filter in five separate phrases while showing the exact query', () => {
  const filter = lessons['find-show-only']
  for (const lang of ['nl', 'en']) {
    const { lines, spoken } = filter[lang]
    expect(lines[1]).toContain('is a:band')
    expect(spoken[1].split('. ')).toEqual([
      /“is”/, lang === 'nl' ? /spatie.*letter A/ : /space.*letter A/,
      lang === 'nl' ? /dubbele punt/ : /colon/, lang === 'nl' ? /“bènd”/ : /“band”/, /Escape/,
    ].map(pattern => expect.stringMatching(pattern)))
  }
})

it('keeps English pronunciation hints out of the Dutch captions and transcript', () => {
  const filter = lessons['find-show-only']
  expect(filter.nl.spoken[2]).toContain('bènds')
  for (const text of [transcript('nl', filter), subtitles('nl', timeline(nl, en), nl, filter)]) {
    expect(text).toContain('is a:band')
    expect(text).toContain('vier bands')
    expect(text).not.toContain('bènd')
  }
})
