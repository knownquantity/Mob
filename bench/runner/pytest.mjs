// Runs a Python library's official tests with a pinned pytest, installed once
// in the cache (never in a model's workspace). Returns the counts from
// pytest's JUnit XML report.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { CACHE } from './util.mjs'

const VENV = path.join(CACHE, 'pytest-venv')
// Python-Markdown's tests also need PyYAML, and its code-highlighting tests
// Pygments; Pygments' style tests need wcag-contrast-ratio. All pinned.
const PACKAGES = ['pytest==8.4.2', 'PyYAML==6.0.3', 'Pygments==2.21.0', 'wcag-contrast-ratio==0.9']

export function pythonForTests() {
  const python = path.join(VENV, 'bin', 'python')
  const ready = path.join(VENV, '.ready')
  if (!fs.existsSync(ready) || fs.readFileSync(ready, 'utf8') !== PACKAGES.join(' ')) {
    fs.rmSync(VENV, { recursive: true, force: true })
    execFileSync('python3', ['-m', 'venv', VENV], { stdio: 'ignore' })
    execFileSync(python, ['-m', 'pip', 'install', '-q', '--disable-pip-version-check', ...PACKAGES], { stdio: 'ignore' })
    fs.writeFileSync(ready, PACKAGES.join(' '))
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
  const failedIds = [...text.matchAll(/<testcase [^>]*classname="([^"]*)" name="([^"]*)"[^>]*>\s*<(failure|error)/g)].map((m) => `${m[1]}::${m[2]}`)
  return { ok: tests > 0 && failed === 0, passed: tests - failed - skipped, failed, skipped, failing: failedIds.slice(0, 20), failedIds }
}
