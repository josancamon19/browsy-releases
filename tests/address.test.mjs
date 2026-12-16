import {test} from 'node:test';
import assert from 'node:assert/strict';
import {destination} from '../extension/address.js';

test('developer addresses and explicit URLs', () => {
  for (const [input, expected] of [
    ['localhost:5173/app', 'http://localhost:5173/app'],
    ['127.0.0.1:8000', 'http://127.0.0.1:8000/'],
    ['[::1]:3000', 'http://[::1]:3000/'],
    ['localhost:443', 'http://localhost:443/'],
    ['devbox:443/docs', 'http://devbox:443/docs'],
    ['localhost:5173/my project?file=src/main file.js', 'http://localhost:5173/my%20project?file=src/main%20file.js'],
    ['127.0.0.1:8000/?q=two words', 'http://127.0.0.1:8000/?q=two%20words'],
    ['[::1]:3000/hello world', 'http://[::1]:3000/hello%20world'],
    ['app.localhost:4040/#two words', 'http://app.localhost:4040/#two%20words'],
    ['example.test/a b', 'https://example.test/a%20b'],
    ['github.com/example', 'https://github.com/example'],
    ['https://localhost:3000', 'https://localhost:3000/'],
    ['example.test:8443', 'https://example.test:8443/'],
    ['  ', null],
  ]) assert.equal(destination(input),expected);
});

test('an explicit URL or a mistyped developer port never becomes a search query', () => {
  for (const input of [
    'http:/localhost:3000/preview?draft=fixture',
    'https:project.localhost/preview',
    'https ://project.localhost/preview',
    'localhost :3000/preview',
    'demo.localhost :3000/preview',
    '127.0.0.1 :3000/preview',
    '[::1] :3000/preview',
    'demo:example@dev.localhost:3000/preview',
    'http://localhost:65536/test-only?q=fixture',
    'https://bad host.test/path',
    'localhost:port/login',
    'project.localhost:30OO/app',
    'devbox.local:80000/?q=fixture',
    '127.0.0.1:99999/path',
    '[::1]:tool/app',
    'example.test:70000/something',
    'devbox:99999/path'
  ]) assert.equal(destination(input),null,input);
});

test('Google queries and unsafe schemes', () => {
  for (const query of ['rust & c++', 'C# docs', 'javascript:alert(1)', 'data:text/html,test', 'foo@bar.com','file:///tmp/document',
    '2026', '3/4', '1.5', '0.75', '1.2.3', '0xff', 'site:github.com rust', 'localhost tutorial', 'how to run localhost:3000/index.html', 'example.test docs', '127.0.0.1 example']) {
    const result=new URL(destination(query));
    assert.equal(result.origin,'https://www.google.com');
    assert.equal(result.searchParams.get('q'),query);
  }
});
