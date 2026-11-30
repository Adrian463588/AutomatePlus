import { expect, it } from 'vitest';
import { authorizeTarget, loadWorkload } from '../sidecar/src/workbench-policy.js';

it('restricts native target origins to loopback and explicitly enabled functional demos', () => {
  expect(authorizeTarget('http://127.0.0.1:8111/form', 'web', false)).toBe('http://127.0.0.1:8111');
  expect(() => authorizeTarget('https://www.saucedemo.com/', 'web', false)).toThrow();
  expect(authorizeTarget('https://www.saucedemo.com/', 'web', true)).toBe('https://www.saucedemo.com');
  expect(() => authorizeTarget('https://www.saucedemo.com/', 'k6', true)).toThrow();
  expect(() => authorizeTarget('http://user@127.0.0.1:8111/', 'k6', true)).toThrow();
});

it('bounds load duration, arrival rate and allocation independently', () => {
  expect(loadWorkload({ targetRps: 10, durationSeconds: 30, maxVUs: 5 }).maxVUs).toBe(5);
  expect(() => loadWorkload({ targetRps: 11, durationSeconds: 30, maxVUs: 5 })).toThrow();
  expect(() => loadWorkload({ targetRps: 4, durationSeconds: 121, maxVUs: 5 })).toThrow();
  expect(() => loadWorkload({ targetRps: 4, durationSeconds: 5, maxVUs: 1, preAllocatedVUs: 2 })).toThrow();
});
