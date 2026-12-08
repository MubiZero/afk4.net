import { afterEach } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { registerTestDom } from '../../scripts/testing/testDom';

registerTestDom(GlobalRegistrator, 'http://localhost/');

const { cleanup } = await import('@testing-library/react');

afterEach(() => {
  cleanup();
});
