import { describe, it, expect } from 'vitest'
import { hermesGuard, isLoopback } from '../tools/hermes-guard.js'

function call({ method = 'POST', url = '/hermes/v1/chat/completions', headers = {}, remoteAddress = '127.0.0.1' }) {
  const res = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v }, end(b) { this.body = b } }
  let passed = false
  hermesGuard({ method, url, socket: { remoteAddress }, headers: { host: '127.0.0.1:5173', ...headers } }, res, () => (passed = true))
  return { passed, status: res.statusCode }
}
const ok = { 'sec-fetch-site': 'same-origin', origin: 'http://127.0.0.1:5173', 'x-cymface': '1' }

describe('hermesGuard', () => {
  it('lets the page through to chat, models and health', () => {
    expect(call({ headers: ok }).passed).toBe(true)
    expect(call({ method: 'GET', url: '/hermes/health', headers: ok }).passed).toBe(true)
    expect(call({ method: 'GET', url: '/hermes/v1/models?x=1', headers: ok }).passed).toBe(true)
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
    for (const [method, url] of [['POST', '/hermes/v1/runs'], ['POST', '/hermes/v1/runs/1/approval'], ['GET', '/hermes/api/jobs'], ['POST', '/hermes/api/sessions'], ['GET', '/hermes/v1/chat/completions']]) {
      expect(call({ method, url, headers: ok })).toEqual({ passed: false, status: 403 })
    }
  })

  it('refuses paths that only look like the mount point', () => {
    for (const url of ['/hermesx/../v1/runs', '/hermes\\v1\\runs', '/hermes%2Fv1/runs', '/hermes;/v1/runs', '/HERMES/v1/models', '/hermes/v1/../v1/models']) {
      expect(call({ method: 'GET', url, headers: ok })).toEqual({ passed: false, status: 403 })
    }
  })

  it('refuses other machines, even with every header right', () => {
    for (const remoteAddress of ['192.0.2.10', '::ffff:192.0.2.10', '2001:db8::1', undefined]) {
      expect(call({ headers: ok, remoteAddress: remoteAddress ?? '' }).passed).toBe(false)
    }
    expect(['127.0.0.1', '::1', '::ffff:127.0.0.1'].every(isLoopback)).toBe(true)
    expect(isLoopback('127.0.0.1.example.com')).toBe(false)
  })

  it('leaves the rest of the site alone', () => {
    expect(call({ method: 'GET', url: '/', remoteAddress: '192.0.2.10' }).passed).toBe(true)
  })
})
