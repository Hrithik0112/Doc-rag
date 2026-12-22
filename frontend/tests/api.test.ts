import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { askQuestion, deleteDocument, listChatHistory, listDocuments, resumeDocument } from '../src/api.ts'

const originalFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = originalFetch })

function handlers() {
  const tokens: string[] = []
  const errors: string[] = []
  const done: unknown[] = []
  return { tokens, errors, done, onSources: () => {},
    onToken: (text: string) => tokens.push(text),
    onError: (text: string) => errors.push(text),
    onDone: (value: unknown) => done.push(value) }
}

function response(chunks: string[]) {
  return new Response(new ReadableStream({ start(controller) {
    for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk))
    controller.close()
  } }))
}

test('handles SSE frames split across network chunks', async () => {
  globalThis.fetch = async () => response([
    'event: token\ndata: "hel', 'lo"\n\nevent: done\ndata: {"unverified_citations":[]}\n\n',
  ])
  const h = handlers()
  await askQuestion('hello', null, h)
  assert.deepEqual(h.tokens, ['hello'])
  assert.deepEqual(h.done, [[]])
})

test('truncated stream fails instead of appearing to finish verification', async () => {
  globalThis.fetch = async () => response(['event: token\ndata: "partial"\n\n'])
  const h = handlers()
  await assert.rejects(askQuestion('hello', null, h), /ended early/)
  assert.deepEqual(h.done, [])
})

test('network failures propagate to chat error recovery', async () => {
  globalThis.fetch = async () => { throw new Error('offline') }
  await assert.rejects(askQuestion('hello', null, handlers()), /offline/)
})

test('server stream error is terminal', async () => {
  globalThis.fetch = async () => response(['event: error\ndata: "quota"\n\n'])
  const h = handlers()
  await askQuestion('hello', null, h)
  assert.deepEqual(h.errors, ['quota'])
  assert.deepEqual(h.done, [])
})

test('document actions and listing reject failed HTTP responses', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ detail: 'Unavailable' }), { status: 503 })
  for (const run of [listDocuments, () => deleteDocument('id'), () => resumeDocument('id')]) {
    await assert.rejects(run(), /Unavailable/)
  }
})

test('successful document deletion accepts an empty 204 response', async () => {
  globalThis.fetch = async () => new Response(null, { status: 204 })
  assert.equal((await deleteDocument('id')).status, 204)
})

test('restores saved questions, answers, and source snapshots', async () => {
  const page = { turns: [{ id: 'turn', question: 'Question?', answer: 'Answer [Page 1]',
    sources: [{ page: 1, excerpt: 'Original passage' }], unverified: [] }], next_before: 'older' }
  globalThis.fetch = async (url) => {
    assert.equal(url, '/api/chat/history')
    return new Response(JSON.stringify(page))
  }
  assert.deepEqual(await listChatHistory(), page)
})

test('history pagination requests the older page', async () => {
  globalThis.fetch = async (url) => {
    assert.equal(url, '/api/chat/history?before=older-id')
    return new Response(JSON.stringify({ turns: [], next_before: null }))
  }
  assert.deepEqual(await listChatHistory('older-id'), { turns: [], next_before: null })
})

test('failed history loading reports an error instead of showing empty history', async () => {
  globalThis.fetch = async () => new Response(null, { status: 503 })
  await assert.rejects(listChatHistory(), /503/)
})

test('reports actual server processing stages in stream order', async () => {
  globalThis.fetch = async () => response([
    'event: sources\ndata: []\n\nevent: token\ndata: "Answer"\n\n',
    'event: status\ndata: {"stage":"verifying"}\n\n',
    'event: status\ndata: {"stage":"saving"}\n\n',
    'event: done\ndata: {"unverified_citations":[]}\n\n',
  ])
  const stages: string[] = []
  await askQuestion('hello', null, { ...handlers(), onStatus: (stage) => stages.push(stage) })
  assert.deepEqual(stages, ['verifying', 'saving'])
})

test('ignores unknown stages and stages arriving after completion', async () => {
  globalThis.fetch = async () => response([
    'event: status\ndata: {"stage":"made-up-progress"}\n\n',
    'event: done\ndata: {"unverified_citations":[]}\n\n',
    'event: status\ndata: {"stage":"saving"}\n\n',
  ])
  const stages: string[] = []
  await askQuestion('hello', null, { ...handlers(), onStatus: (stage) => stages.push(stage) })
  assert.deepEqual(stages, [])
})
