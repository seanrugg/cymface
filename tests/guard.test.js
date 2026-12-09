import { describe, it, expect } from 'vitest'
import { hermesGuard } from '../tools/hermes-guard.js'

function call({ method = 'POST', url = '/v1/chat/completions', headers = {} }) {
  const res = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v }, end(b) { this.body = b } }
  let passed = false
  hermesGuard({ method, url, headers: { host: '127.0.0.1:5173', ...headers } }, res, () => (passed = true))
  return { passed, status: res.statusCode }
}
const ok = { 'sec-fetch-site': 'same-origin', origin: 'http://127.0.0.1:5173', 'x-cymface': '1' }

describe('hermesGuard', () => {
  it('lets the page through to chat, models and health', () => {
    expect(call({ headers: ok }).passed).toBe(true)
    expect(call({ method: 'GET', url: '/health', headers: ok }).passed).toBe(true)
    expect(call({ method: 'GET', url: '/v1/models?x=1', headers: ok }).passed).toBe(true)
  })

  it('refuses a cross-site request from another page in the browser', () => {
    expect(call({ headers: { ...ok, 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' } }))
      .toEqual({ passed: false, status: 403 })
  })

  it('refuses a mismatched Origin even without Sec-Fetch-Site', () => {
    expect(call({ headers: { origin: 'http://localhost:9999', 'x-cymface': '1' } }).passed).toBe(false)
  })

  it('refuses a simple cross-site POST without the custom header', () => {
    expect(call({ headers: { 'sec-fetch-site': 'same-origin' } }).passed).toBe(false)
  })

  it('keeps runs, approvals, jobs and sessions closed', () => {
    for (const [method, url] of [['POST', '/v1/runs'], ['POST', '/v1/runs/1/approval'], ['GET', '/api/jobs'], ['POST', '/api/sessions'], ['GET', '/v1/chat/completions']]) {
      expect(call({ method, url, headers: ok })).toEqual({ passed: false, status: 403 })
    }
  })
})
