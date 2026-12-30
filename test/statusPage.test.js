import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkAccess, checkAccessToOpen } from '../src/access.js';
import { commands } from '../src/commands/index.js';
import { forms, parseTime, SERVICES } from '../src/commands/statusPage.js';
import { heartbeatSender } from '../src/statusPage.js';

const config = { ozstatus: { url: 'https://status.test', token: 'key' } };
const quiet = { info() {}, warn() {}, error() {} };
const db = { member: async () => ({ cid: '1234567', active: true, hasAttribute: true }) };
const status = commands.get('status');
const answer = (code, body) => async () => new Response(JSON.stringify(body), { status: code });

/** Sends a form back, and returns the reply and what the status page was sent. */
async function submit(action, texts, selects, fetch = answer(201, { id: 5, title: 'T', state: 'investigating', url: 'https://status.test' })) {
  const sent = [];
  let reply;
  const interaction = {
    customId: `status:${action}`,
    user: { id: '111', tag: 'jane' },
    fields: { getTextInputValue: (id) => texts[id] ?? '', getStringSelectValues: (id) => selects[id] },
    editReply: async (value) => (reply = value.content ?? value),
  };
  await status.submit(interaction, { db, config, log: quiet, fetch: (url, options) => { sent.push({ url, ...options, body: JSON.parse(options.body) }); return fetch(); } });
  return { reply, sent };
}

test('/status needs its attribute and is hidden until given', () => {
  assert.equal(status.attribute, 'Manage OzSystem Status Page');
  assert.equal(status.data.toJSON().default_member_permissions, '0');
  assert.deepEqual(status.data.toJSON().options.map((option) => option.name), ['report', 'maintenance', 'update']);
});

test('every form is one Discord accepts: at most five fields, and labels within 45 characters', () => {
  const long = { id: 1, title: 'x'.repeat(120), state: 'investigating', affects: 'y'.repeat(120) };
  for (const modal of [forms.report(), forms.maintenance(), forms.update([long]), forms.updateOne(5, 'noticed')]) {
    const json = modal.toJSON();
    assert.ok(json.components.length <= 5 && json.title.length <= 45);
    for (const field of json.components) {
      assert.ok(field.label.length <= 45 && (field.description ?? '').length <= 100);
    }
  }
});

test('a report goes to the status page with the CID of who made it', async () => {
  const { reply, sent } = await submit('report', { title: ' Down ', message: 'On it.', started_at: '2027-01-31 9:30' }, { kind: ['outage'], components: ['ozbays', 'bot'] });
  assert.equal(sent[0].url, 'https://status.test/api/v1/bot/incidents');
  assert.equal(sent[0].headers.Authorization, 'Bearer key');
  assert.deepEqual(sent[0].body, { message: 'On it.', cid: 1234567, kind: 'outage', components: ['ozbays', 'bot'], title: 'Down', started_at: '2027-01-31 09:30' });
  assert.match(reply, /on the status page: \*\*T\*\* \(Investigating\)/);
});

test('maintenance leaves out the times left blank', async () => {
  const { sent } = await submit('maintenance', { title: 'Upgrade', message: 'Soon.' }, { components: ['ozpax'] });
  assert.deepEqual(sent[0].body, { message: 'Soon.', cid: 1234567, kind: 'maintenance', components: ['ozpax'], title: 'Upgrade' });
});

test('an update can keep the state or change it', async () => {
  const same = await submit('update', { message: 'Still on it.' }, { incident: ['5:identified'], state: ['same'] });
  assert.equal(same.sent[0].url, 'https://status.test/api/v1/bot/incidents/5/updates');
  assert.equal(same.sent[0].body.state, 'identified');
  assert.equal((await submit('update', { message: 'Done.' }, { incident: ['5:identified'], state: ['resolved'] })).sent[0].body.state, 'resolved');
});

test('what they wrote is given back when it is refused or a time makes no sense', async () => {
  const bad = await submit('maintenance', { message: 'My words', started_at: 'tomorrow' }, { components: ['ozpax'] });
  assert.equal(bad.sent.length, 0);
  assert.match(bad.reply, /isn't a time[^]*My words/);

  const refused = await submit('report', { message: 'My words' }, { kind: ['outage'], components: ['ozpax'] }, answer(422, { errors: { title: ['The title field is required.'] } }));
  assert.match(refused.reply, /title field is required[^]*My words/);

  const down = await submit('report', { message: 'My words' }, { kind: ['outage'], components: ['ozpax'] }, async () => { throw new Error('ECONNREFUSED'); });
  assert.match(down.reply, /Couldn't reach[^]*My words/);
});

test('times are read as typed or not at all', () => {
  assert.equal(parseTime(' '), '');
  assert.equal(parseTime('2027-01-31T09:30'), '2027-01-31 09:30');
  assert.equal(parseTime('31/01/2027 09:30'), null);
});

/** Presses a button on a message to staff. */
async function press(customId, fetch) {
  const seen = { sent: [] };
  await status.press(
    { customId, user: { id: '111', tag: 'jane' }, editReply: async (value) => (seen.message = value), followUp: async (value) => (seen.told = value.content), showModal: async (modal) => (seen.modal = modal.toJSON()) },
    { db, config, log: quiet, fetch: (url, options) => { seen.sent.push({ url, body: JSON.parse(options.body) }); return fetch(); } },
  );
  return seen;
}

test('the investigating button says so once, and changes the message', async () => {
  const alert = { embeds: [], components: [] };
  const first = await press('status:investigating:5', answer(200, { id: 5, state: 'investigating', alert }));
  assert.equal(first.sent[0].url, 'https://status.test/api/v1/bot/incidents/5/updates');
  assert.deepEqual(first.sent[0].body, { state: 'investigating', from: 'noticed', message: 'We are looking into it.', cid: 1234567 });
  assert.deepEqual(first.message, alert);

  const second = await press('status:investigating:5', answer(422, { errors: { from: ['Someone got there first: it is now Investigating.'] } }));
  assert.match(second.told, /got there first/);
  assert.equal(second.message, undefined);
});

test('the update button opens a form for that report', async () => {
  assert.equal(status.opensForm('status:update:5:noticed'), true);
  assert.equal(status.opensForm('status:investigating:5'), false);
  const { modal, sent } = await press('status:update:5:noticed');
  assert.equal(modal.custom_id, 'status:update:5:noticed');
  assert.equal(sent.length, 0);

  const same = await submit('update:5:noticed', { message: 'Seen.' }, { state: ['same'] });
  assert.equal(same.sent[0].url, 'https://status.test/api/v1/bot/incidents/5/updates');
  assert.equal(same.sent[0].body.state, 'noticed');
});

test('update says so when nothing is open, and otherwise shows the form', async () => {
  const run = async (incidents) => {
    const shown = {};
    await status.execute(
      { options: { getSubcommand: () => 'update' }, reply: async (value) => (shown.reply = value.content), showModal: async (modal) => (shown.modal = modal.toJSON()) },
      { config, log: quiet, fetch: answer(200, { incidents }) },
    );
    return shown;
  };
  assert.match((await run([])).reply, /Nothing is open/);
  const { modal } = await run([{ id: 5, title: 'OzBays is down', state: 'investigating', affects: 'OzBays' }]);
  assert.equal(modal.components[0].component.options[0].value, '5:investigating');
});

test('a slow database still opens the form, but a quick no is a no, and the form is checked when it comes back', async () => {
  const slow = { member: () => new Promise((resolve) => { setTimeout(resolve, 60, { cid: '1', hasAttribute: false }); }) };
  assert.equal((await checkAccessToOpen(status, '1', slow, 'https://oz.test', 5)).allowed, true);
  assert.equal((await checkAccess(status, '1', slow, 'https://oz.test')).allowed, false);
  assert.equal((await checkAccessToOpen(status, '1', { member: async () => null }, 'https://oz.test')).allowed, false);
});

test('the heartbeat is sent, and a status page that is down is logged once', async () => {
  const warnings = [];
  const infos = [];
  let up = false;
  const urls = [];
  const beat = heartbeatSender({
    config,
    log: { warn: (message) => warnings.push(message), info: (message) => infos.push(message) },
    fetch: async (url, { method }) => { urls.push(`${method} ${url}`); if (!up) throw new Error('down'); return new Response('{"ok":true}'); },
  });
  await beat();
  await beat();
  up = true;
  await beat();
  assert.equal(urls[0], 'POST https://status.test/api/v1/bot/heartbeat');
  assert.equal(warnings.length, 1);
  assert.equal(infos.length, 1);

  let called = false;
  await heartbeatSender({ config: { ozstatus: { token: '' } }, log: quiet, fetch: () => { called = true; } })();
  assert.equal(called, false);
});

test('there is a choice for each service', () => assert.equal(Object.keys(SERVICES).length, 6));
