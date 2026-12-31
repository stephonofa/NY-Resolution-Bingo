// End-to-end run of the whole game against a running local server.
// It expects an empty database, so clear local data first:
//   rm -rf .wrangler/state
//   npx wrangler dev --port 8787   (in one terminal)
//   npm run test:e2e               (in another)
const BASE = process.env.BASE_URL ?? 'http://localhost:8787'
let checks = 0

async function call(method, path, token, body) {
  const res = await fetch(BASE + '/api' + path, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let data
  try { data = JSON.parse(text) } catch { data = text }
  return { status: res.status, data }
}
function check(cond, what) {
  checks++
  if (!cond) { console.error('FAILED: ' + what); process.exit(1) }
}
async function ok(method, path, token, body) {
  const r = await call(method, path, token, body)
  check(r.status === 200, `${method} ${path} -> ${r.status} ${JSON.stringify(r.data)}`)
  return r.data
}
async function refused(status, method, path, token, body) {
  const r = await call(method, path, token, body)
  check(r.status === status, `${method} ${path} should be ${status}, got ${r.status} ${JSON.stringify(r.data)}`)
  check(typeof r.data.error === 'string' && r.data.error.length > 5, 'error has a message')
  return r.data
}
const list = (who, n = 25) => Array.from({ length: n }, (_, i) => ({ text: `${who} goal ${i + 1}`, tagId: null }))

// --- create a group and join by invite link
const sam = (await ok('POST', '/groups', null, { groupName: 'The Crew', name: 'Sam' })).token
let state = await ok('GET', '/state', sam)
check(state.me.isAdmin && state.group.name === 'The Crew' && state.tags.length >= 5, 'creator is admin, tags seeded')
const code = state.group.joinCode
const invite = await ok('GET', `/invite/${code}`)
check(invite.groupName === 'The Crew' && invite.memberNames[0] === 'Sam', 'invite preview')
await refused(404, 'GET', '/invite/nope1234')
const tokens = { Sam: sam }
for (const name of ['Ana', 'Ben', 'Cy']) tokens[name] = (await ok('POST', `/invite/${code}/join`, null, { name })).token
await refused(409, 'POST', `/invite/${code}/join`, null, { name: 'ana' })
await refused(400, 'POST', `/invite/${code}/join`, null, { name: '   ' })
await refused(401, 'GET', '/state', 'not-a-real-token')
await refused(401, 'GET', '/state')

// --- drafting and submitting lists
await ok('PUT', '/me/list', tokens.Ana, { items: list('Ana', 10) })
await refused(400, 'POST', '/me/list/submit', tokens.Ana)
state = await ok('GET', '/state', sam)
check(state.resolutions.length === 0, "drafts are not visible to other people")
state = await ok('GET', '/state', tokens.Ana)
check(state.resolutions.length === 10, 'my own draft is visible to me')
await refused(400, 'PUT', '/me/list', tokens.Ana, { items: list('Ana', 26) })
await refused(400, 'PUT', '/me/list', tokens.Ana, { items: [{ text: 'x'.repeat(121) }] })
const tagId = state.tags[0].id
for (const name of ['Sam', 'Ana', 'Ben']) {
  const items = list(name)
  items[0].tagId = tagId
  await ok('PUT', '/me/list', tokens[name], { items })
  await ok('POST', '/me/list/submit', tokens[name])
}
await refused(409, 'PUT', '/me/list', tokens.Ana, { items: list('Ana') })
// reopen and resubmit before anything is handed out
await ok('POST', '/me/list/reopen', tokens.Ben)
await ok('PUT', '/me/list', tokens.Ben, { items: list('Ben v2') })
await ok('POST', '/me/list/submit', tokens.Ben)

// --- ratings
state = await ok('GET', '/state', sam)
check(state.resolutions.length === 75, 'three submitted lists are visible')
const friendGoal = state.resolutions.find((r) => r.ownerId !== state.me.id)
const mine = state.resolutions.find((r) => r.ownerId === state.me.id)
check(mine.tagId === tagId, 'tag saved')
await refused(403, 'PUT', `/resolutions/${mine.id}/rating`, sam, { score: 5 })
await refused(400, 'PUT', `/resolutions/${friendGoal.id}/rating`, sam, { score: 11 })
await ok('PUT', `/resolutions/${friendGoal.id}/rating`, sam, { score: 8 })
await ok('PUT', `/resolutions/${friendGoal.id}/rating`, sam, { score: 6 })
const other = Object.entries(tokens).find(([n]) => n === 'Cy')[1]
await ok('PUT', `/resolutions/${friendGoal.id}/rating`, other, { score: 9 })
state = await ok('GET', '/state', sam)
const rated = state.resolutions.find((r) => r.id === friendGoal.id)
check(rated.ratingAvg === 7.5 && rated.ratingCount === 2 && state.myRatings[friendGoal.id] === 6, 'rating average after an edit')

// --- handing lists out
await refused(403, 'POST', '/admin/assign', tokens.Ana)
check((await ok('POST', '/admin/assign', sam)).assigned === 3, 'first round assigns three')
await refused(409, 'POST', '/admin/assign', sam)
await refused(409, 'POST', '/me/list/reopen', tokens.Ana)
state = await ok('GET', '/state', sam)
const byName = Object.fromEntries(state.members.map((m) => [m.name, m]))
const submitted = state.members.filter((m) => m.submitted)
check(submitted.every((m) => m.arrangerId && m.arrangerId !== m.id), 'nobody arranges their own card')
check(new Set(submitted.map((m) => m.arrangerId)).size === 3, 'everyone arranges exactly one card')
check(byName.Cy.arrangerId === null, 'someone who has not submitted is left out')

// --- arranging
const tokenById = Object.fromEntries(state.members.map((m) => [m.id, tokens[m.name]]))
const me = byName.Sam
const myArranger = tokenById[me.arrangerId]
const myIds = state.resolutions.filter((r) => r.ownerId === me.id).map((r) => r.id)
const order = myIds.slice().reverse()
const notArranger = Object.values(tokens).find((t) => t !== myArranger && t !== sam)
await refused(403, 'PUT', `/cards/${me.id}/layout`, notArranger, { order })
await refused(403, 'PUT', `/cards/${me.id}/layout`, sam, { order })
await refused(400, 'PUT', `/cards/${me.id}/layout`, myArranger, { order: order.slice(1) })
await refused(400, 'PUT', `/cards/${me.id}/layout`, myArranger, { order: [...order.slice(1), order[1]] })
await refused(409, 'POST', `/resolutions/${myIds[0]}/updates`, sam, { text: 'too early', status: 'on_track' })
await ok('PUT', `/cards/${me.id}/layout`, myArranger, { order })
state = await ok('GET', '/state', sam)
check(!state.members.find((m) => m.id === me.id).cardLocked, 'saving a draft layout does not lock')
await ok('PUT', `/cards/${me.id}/layout`, myArranger, { order, lock: true })
await refused(409, 'PUT', `/cards/${me.id}/layout`, myArranger, { order, lock: true })
state = await ok('GET', '/state', sam)
const pos = Object.fromEntries(state.resolutions.filter((r) => r.ownerId === me.id).map((r) => [r.tilePos, r]))
check(order.every((id, i) => pos[i].id === id), 'layout is what the arranger chose')
check(state.members.find((m) => m.id === me.id).cardLocked, 'card is live')

// reassign an unlocked card
const waiting = state.members.find((m) => m.submitted && !m.cardLocked)
const re = await ok('POST', `/admin/cards/${waiting.id}/reassign`, sam)
check(re.arrangerId !== waiting.id && re.arrangerId !== waiting.arrangerId, 'reassign picks someone new')
await refused(409, 'POST', `/admin/cards/${me.id}/reassign`, sam)

// --- check-ins and tile colour
const tile = pos[0]
await refused(403, 'POST', `/resolutions/${tile.id}/updates`, myArranger, { text: 'not mine', status: 'on_track' })
await refused(400, 'POST', `/resolutions/${tile.id}/updates`, sam, { text: 'hm', status: 'great' })
await ok('POST', `/resolutions/${tile.id}/updates`, sam, { text: 'Went twice this week', status: 'on_track' })
state = await ok('GET', '/state', sam)
let t = state.resolutions.find((r) => r.id === tile.id)
check(t.signal === 'green' && t.updateCount === 1 && t.lastUpdateAt, 'one good check-in turns the tile green')
await ok('POST', `/resolutions/${tile.id}/updates`, sam, { text: 'Skipped everything', status: 'slipping' })
await ok('POST', `/resolutions/${tile.id}/updates`, sam, { text: 'Skipped again', status: 'slipping' })
state = await ok('GET', '/state', sam)
t = state.resolutions.find((r) => r.id === tile.id)
check(t.signal === 'red' && t.updateCount === 3, 'two slips turn it red')
let history = (await ok('GET', `/resolutions/${tile.id}/updates`, tokens.Ana)).items
check(history.length === 3 && history[0].text === 'Skipped again', 'friends can read a tile history, newest first')
await refused(404, 'DELETE', `/updates/${history[0].id}`, tokens.Ana)
await ok('DELETE', `/updates/${history[0].id}`, sam)
await ok('DELETE', `/updates/${history[1].id}`, sam)
state = await ok('GET', '/state', sam)
t = state.resolutions.find((r) => r.id === tile.id)
check(t.signal === 'green' && t.updateCount === 1, 'deleting check-ins recomputes the colour')

// --- done tiles and bingo
for (const p of [0, 1, 2, 3]) check((await ok('POST', `/resolutions/${pos[p].id}/done`, sam, { done: true })).newLines.length === 0, 'no bingo yet')
let done = await ok('POST', `/resolutions/${pos[4].id}/done`, sam, { done: true })
check(done.newLines.length === 1 && done.newLines[0] === 0, 'fifth tile in row 1 is a bingo')
check((await ok('POST', `/resolutions/${pos[4].id}/done`, sam, { done: true })).newLines.length === 0, 'marking twice changes nothing')
let feed = (await ok('GET', '/feed', tokens.Ana)).items
check(feed[0].kind === 'bingo' && feed[0].line === 0 && feed[1].kind === 'done', 'bingo is in the feed')
await ok('POST', `/resolutions/${pos[2].id}/done`, sam, { done: false })
feed = (await ok('GET', '/feed', tokens.Ana)).items
check(!feed.some((f) => f.kind === 'bingo'), 'undoing a tile removes the bingo post')
check(feed.filter((f) => f.kind === 'done').length === 4, 'and its done post')
check(feed.some((f) => f.kind === 'card') && feed.some((f) => f.kind === 'joined') && feed.some((f) => f.kind === 'submitted'), 'other feed events')
await refused(403, 'POST', `/resolutions/${pos[5].id}/done`, tokens.Ana, { done: true })

// --- a friend joins late
tokens.Dee = (await ok('POST', `/invite/${code}/join`, null, { name: 'Dee' })).token
for (const name of ['Cy', 'Dee']) {
  await ok('PUT', '/me/list', tokens[name], { items: list(name) })
  await ok('POST', '/me/list/submit', tokens[name])
}
check((await ok('POST', '/admin/assign', sam)).assigned === 2, 'second round assigns the two late lists')
state = await ok('GET', '/state', sam)
const late = state.members.filter((m) => ['Cy', 'Dee'].includes(m.name))
check(late.every((m) => m.arrangerId && m.arrangerId !== m.id), 'late joiners get arrangers')
check(late[0].arrangerId !== late[1].arrangerId, 'the two late cards go to two different people')
const jobs = state.members.map((m) => state.members.filter((o) => o.arrangerId === m.id).length)
check(Math.max(...jobs) <= 2, 'nobody ends up arranging more than two cards')

// --- tags, admin, reminders
const tag = (await ok('POST', '/tags', tokens.Ana, { name: 'Music' })).tag
check((await ok('POST', '/tags', tokens.Ben, { name: 'music' })).tag.id === tag.id, 'tags are not duplicated')
await refused(403, 'PATCH', '/group', tokens.Ana, { name: 'Hijack' })
await ok('PATCH', '/group', sam, { name: 'The Crew 2027' })
await refused(400, 'PATCH', '/group', sam, { webhookUrl: 'https://example.com/hook' })
await ok('PATCH', '/group', sam, { webhookUrl: '' })
state = await ok('GET', '/state', tokens.Ana)
check(state.group.name === 'The Crew 2027' && !('webhookUrl' in state.group), 'only the admin sees the webhook')
const relinked = (await ok('POST', `/admin/members/${byName.Ana.id}/relink`, sam)).token
await refused(401, 'GET', '/state', tokens.Ana)
check((await ok('GET', '/state', relinked)).me.name === 'Ana', 'new personal link works, old one does not')
const newCode = (await ok('POST', '/admin/invite/rotate', sam)).joinCode
await refused(404, 'GET', `/invite/${code}`)
const tmp = (await ok('POST', `/invite/${newCode}/join`, null, { name: 'Typo' })).token
state = await ok('GET', '/state', sam)
await ok('DELETE', `/admin/members/${state.members.find((m) => m.name === 'Typo').id}`, sam)
await refused(401, 'GET', '/state', tmp)
await refused(409, 'DELETE', `/admin/members/${byName.Ben.id}`, sam)
await ok('PATCH', '/me', relinked, { name: 'Ana P' })
await refused(409, 'PATCH', '/me', relinked, { name: 'ben' })
const key = (await ok('GET', '/push/key', sam)).key
check(key.length > 80 && key === (await ok('GET', '/push/key', relinked)).key, 'push key is stable')
await refused(400, 'POST', '/push/subscribe', sam, { endpoint: 'https://example.com/push' })
const remind = await ok('POST', '/admin/remind', sam)
check(remind.nudged >= 1 && remind.pushesSent === 0 && remind.discordPosted === false, 'reminder run reports who is waiting')
const ics = await call('GET', '/reminder.ics')
check(ics.status === 200 && ics.data.includes('RRULE:FREQ=WEEKLY') && ics.data.includes('BEGIN:VALARM'), 'calendar reminder')
await refused(404, 'GET', '/nothing-here', sam)

// --- one-off and ongoing goals, and labels set by the group's creator
state = await ok('GET', '/state', sam)
const samId = state.me.id
const theirs = state.resolutions.find((r) => r.ownerId !== samId && r.ratingCount > 0)
check(theirs.kind === null, 'goals start without a kind')
const friendToken = tokens.Ben
await refused(403, 'PATCH', `/admin/resolutions/${theirs.id}`, friendToken, { kind: 'ongoing' })
await refused(400, 'PATCH', `/admin/resolutions/${theirs.id}`, sam, { kind: 'sometimes' })
await refused(400, 'PATCH', `/admin/resolutions/${theirs.id}`, sam, { tagId: 999999 })
await refused(400, 'PATCH', `/admin/resolutions/${theirs.id}`, sam, {})
await ok('PATCH', `/admin/resolutions/${theirs.id}`, sam, { kind: 'ongoing' })
await ok('PATCH', `/admin/resolutions/${theirs.id}`, sam, { tagId: tag.id })
state = await ok('GET', '/state', friendToken)
const relabelled = state.resolutions.find((r) => r.id === theirs.id)
check(relabelled.kind === 'ongoing' && relabelled.tagId === tag.id, 'everyone sees the new labels')
check(JSON.stringify({ ...relabelled, kind: null, tagId: theirs.tagId }) === JSON.stringify(theirs), 'nothing else about the goal changed')

// --- the creator can reword a goal after hand-out; only that goal is rated again
state = await ok('GET', '/state', sam)
const sibling = state.resolutions.find((r) => r.ownerId === theirs.ownerId && r.id !== theirs.id)
await ok('PUT', `/resolutions/${sibling.id}/rating`, sam, { score: 4 })
await ok('PUT', `/resolutions/${theirs.id}/rating`, sam, { score: 7 })
const goalOf = async (id, token = sam) => { const s = await ok('GET', '/state', token); return { ...s.resolutions.find((r) => r.id === id), mine: s.myRatings[id] } }
const beforeEdit = await goalOf(theirs.id)
check(beforeEdit.ratingCount >= 1 && beforeEdit.mine === 7, 'goal is rated before the edit')
await refused(403, 'PATCH', `/admin/resolutions/${theirs.id}`, friendToken, { text: 'Hijacked' })
await refused(400, 'PATCH', `/admin/resolutions/${theirs.id}`, sam, { text: '   ' })
await refused(400, 'PATCH', `/admin/resolutions/${theirs.id}`, sam, { text: 'x'.repeat(121) })
check((await ok('PATCH', `/admin/resolutions/${theirs.id}`, sam, { text: beforeEdit.text })).reworded === false, 'same wording changes nothing')
check((await goalOf(theirs.id)).ratingCount === beforeEdit.ratingCount, 'and keeps the ratings')
check((await ok('PATCH', `/admin/resolutions/${theirs.id}`, sam, { text: '  Something   important  ' })).reworded === true, 'wording changed')
let edited = await goalOf(theirs.id)
check(edited.text === 'Something important' && edited.ratingCount === 0 && edited.ratingAvg === null && edited.mine === undefined, 'its ratings are cleared')
check(edited.tilePos === beforeEdit.tilePos && edited.kind === beforeEdit.kind && edited.tagId === beforeEdit.tagId && edited.listPos === beforeEdit.listPos, 'its place on the card and labels stay')
const untouched = await goalOf(sibling.id)
check(untouched.ratingCount === 1 && untouched.mine === 4 && untouched.text === sibling.text, 'the other goals keep their ratings')
await ok('PUT', `/resolutions/${theirs.id}/rating`, sam, { score: 9 })
await ok('PATCH', `/admin/resolutions/${theirs.id}`, sam, { text: 'Something important!', rerate: false })
edited = await goalOf(theirs.id)
check(edited.text === 'Something important!' && edited.ratingCount === 1 && edited.mine === 9, 'a typo fix can keep the ratings')
await refused(403, 'PATCH', `/admin/resolutions/${theirs.id}`, friendToken, { rerate: true })
await ok('PATCH', `/admin/resolutions/${theirs.id}`, sam, { rerate: true })
edited = await goalOf(theirs.id)
check(edited.text === 'Something important!' && edited.ratingCount === 0 && edited.mine === undefined, 'ratings can be cleared without a new wording')
check((await goalOf(sibling.id)).ratingCount === 1, 'on that goal only')
feed = (await ok('GET', '/feed', friendToken)).items
check(feed.filter((f) => f.kind === 'edited' && f.resolutionId === theirs.id && f.subjectId === theirs.ownerId).length === 2, 'each change is posted in the feed')
state = await ok('GET', '/state', sam)
const stamped = state.resolutions.find((r) => r.ownerId === samId && r.completedAt)
await refused(409, 'PATCH', `/admin/resolutions/${stamped.id}`, sam, { text: 'Easier goal' })
await refused(409, 'PATCH', `/admin/resolutions/${stamped.id}`, sam, { rerate: true })
await ok('PATCH', `/admin/resolutions/${stamped.id}`, sam, { kind: 'one_off' })

// --- ongoing goals cannot be stamped before the group's date
const today = new Date()
const day = (offset) => new Date(today.getTime() + offset * 86400000).toISOString().slice(0, 10)
state = await ok('GET', '/state', sam)
check(state.group.ongoingFrom === `${state.group.year}-12-31`, 'the date starts as the last day of the year')
await refused(403, 'PATCH', '/group', friendToken, { ongoingFrom: day(5) })
await refused(400, 'PATCH', '/group', sam, { ongoingFrom: '2027-02-30' })
await ok('PATCH', '/group', sam, { ongoingFrom: day(5) })
state = await ok('GET', '/state', friendToken)
check(state.group.ongoingFrom === day(5) && state.group.ongoingOpen === false, 'everyone sees the new date')
state = await ok('GET', '/state', sam)
const open = state.resolutions.filter((r) => r.ownerId === samId && !r.completedAt)
await ok('PATCH', `/admin/resolutions/${open[0].id}`, sam, { kind: 'ongoing' })
await ok('PATCH', `/admin/resolutions/${open[1].id}`, sam, { kind: 'one_off' })
const early = await refused(409, 'POST', `/resolutions/${open[0].id}/done`, sam, { done: true })
check(early.error.includes('ongoing goal'), 'the refusal says why')
await ok('POST', `/resolutions/${open[0].id}/updates`, sam, { text: 'Four times this week', status: 'on_track' })
await ok('POST', `/resolutions/${open[1].id}/done`, sam, { done: true })
await ok('PATCH', '/group', sam, { ongoingFrom: day(-2) })
check((await ok('GET', '/state', sam)).group.ongoingOpen === true, 'the date has come')
await ok('POST', `/resolutions/${open[0].id}/done`, sam, { done: true })
await ok('PATCH', '/group', sam, { ongoingFrom: day(30) })
state = await ok('GET', '/state', sam)
check(!!state.resolutions.find((r) => r.id === open[0].id).completedAt, 'moving the date later keeps existing stamps')
await ok('POST', `/resolutions/${open[0].id}/done`, sam, { done: false })
await refused(409, 'POST', `/resolutions/${open[0].id}/done`, sam, { done: true })

const eve = (await ok('POST', `/invite/${newCode}/join`, null, { name: 'Eve' })).token
await ok('PUT', '/me/list', eve, { items: [{ text: 'Run a marathon', kind: 'one_off' }, { text: 'Stretch daily', kind: 'ongoing' }, { text: 'Something', kind: 'nonsense' }] })
state = await ok('GET', '/state', eve)
const eves = state.resolutions.filter((r) => r.ownerId === state.me.id)
check(eves.map((r) => r.kind).join() === 'one_off,ongoing,', 'writers can set the kind themselves')
await refused(409, 'PATCH', `/admin/resolutions/${eves[0].id}`, sam, { kind: 'ongoing' })

// --- only a handful of groups per site
let created = 1
while (created < 5) {
  await ok('POST', '/groups', null, { groupName: `Extra ${created}`, name: 'Someone' })
  created++
}
await refused(403, 'POST', '/groups', null, { groupName: 'One too many', name: 'Someone' })

console.log(`All ${checks} checks passed.`)
