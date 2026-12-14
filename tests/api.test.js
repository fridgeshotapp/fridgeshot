// Tests de los endpoints que quedan (sin IA): validación de entrada y métodos.
const test = require('node:test');
const assert = require('node:assert');
const { queue, call } = require('./helpers');

test('client-error: acepta un error y rechaza cuerpos vacíos', async () => {
  queue();
  assert.equal((await call('client-error.js', { message: 'boom' })).statusCode, 204);
  assert.equal((await call('client-error.js', {})).statusCode, 400);
});

test('todos los endpoints POST rechazan GET con 405', async () => {
  for (const f of ['waitlist.js', 'client-error.js']) {
    const res = await call(f, null, { method: 'GET' });
    assert.equal(res.statusCode, 405, f);
  }
});
