// Runs a Python library's official tests with a pinned pytest, installed once
// in the cache (never in a model's workspace). Returns the counts from
// pytest's JUnit XML report.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { CACHE } from './util.mjs'

const VENV = path.join(CACHE, 'pytest-venv')
const PYTEST = 'pytest==8.4.2'

export function pythonForTests() {
  const python = path.join(VENV, 'bin', 'python')
  if (!fs.existsSync(path.join(VENV, '.ready'))) {
    fs.rmSync(VENV, { recursive: true, force: true })
    execFileSync('python3', ['-m', 'venv', VENV], { stdio: 'ignore' })
    execFileSync(python, ['-m', 'pip', 'install', '-q', '--disable-pip-version-check', PYTEST], { stdio: 'ignore' })
    fs.writeFileSync(path.join(VENV, '.ready'), PYTEST)
  }
  return python
}

/**
 * @param {string} dir the folder pytest runs in
 * @param {string[]} args pytest arguments (test paths, -k …)
 * @param {object} env extra environment, such as PYTHONPATH
 */
export function runPytest(dir, args, env = {}) {
  const python = pythonForTests()
  const xml = path.join(dir, '.junit.xml')
  try {
    execFileSync(python, ['-m', 'pytest', '-q', '-p', 'no:cacheprovider', `--junitxml=${xml}`, ...args], { cwd: dir, stdio: 'ignore', timeout: 1800e3, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', ...env } })
  } catch {}
  if (!fs.existsSync(xml)) return { ok: false, passed: 0, failed: null, error: 'the official tests did not run' }
  const text = fs.readFileSync(xml, 'utf8')
  const attr = (name) => [...text.matchAll(new RegExp(`<testsuite [^>]*\\b${name}="(\\d+)"`, 'g'))].reduce((a, m) => a + Number(m[1]), 0)
  const tests = attr('tests')
  const failed = attr('failures') + attr('errors')
  const skipped = attr('skipped')
  const failing = [...text.matchAll(/<testcase [^>]*classname="([^"]*)" name="([^"]*)"[^>]*>\s*<(failure|error)/g)].map((m) => `${m[1]}::${m[2]}`).slice(0, 20)
  return { ok: tests > 0 && failed === 0, passed: tests - failed - skipped, failed, skipped, failing }
}
