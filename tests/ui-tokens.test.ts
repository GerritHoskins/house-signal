import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { UiHarness, type UiNode } from './ui-harness';
import type { HouseSignalViewProps } from '../src/ui/types';

function props(): HouseSignalViewProps {
  const noop = async () => {};
  return { configured: true, loading: false, busy: false, session: { userId: 'alex', email: 'alex@example.test' },
    local: { snapshot: { household: { id: 'home', name: 'Maple House', ownerId: 'alex', revision: 1 },
      members: [{ id: 'alex', displayName: 'Alex', role: 'owner' }, { id: 'sam', displayName: 'Sam', role: 'member' }],
      cards: [{ id: 'plants', householdId: 'home', name: 'Kitchen herbs', kind: 'last_done', preset: 'plants', actionLabel: 'Report watered', freshnessHours: null, revision: 1, cycleId: null, phase: 'idle' }],
      activities: [], cursor: 1, serverTime: '2026-11-07T12:00:00Z' }, outbox: [], lastSyncedAt: null, accessRevoked: false },
    syncing: false, online: true, error: null, notice: null, invitation: null,
    onSendCode: noop, onVerifyCode: noop, onCreateHousehold: noop, onJoinHousehold: noop, onSaveCard: noop, onReport: noop, onCorrect: noop, onResolve: noop,
    onSync: noop, onInvite: noop, onRevokeInvites: noop, onRemoveMember: noop, onLeave: noop, onExport: noop, onDeleteHousehold: noop, onDeleteAccount: noop, onSignOut: noop, onResetLocalSession: noop, onClearMessage() {},
  };
}
const styleOf = (node: UiNode): Record<string, any> => {
  const style = typeof node.props.style === 'function' ? node.props.style({ pressed: false }) : node.props.style;
  return Object.assign({}, ...[style].flat(4).filter(Boolean));
};
/** A frontmatter section of DESIGN.md as { camelCaseName: number }. */
function designTokens(section: string): Record<string, number> {
  const design = readFileSync('DESIGN.md', 'utf8').replace(/\r\n/g, '\n');
  const body = design.match(new RegExp(`^${section}:\\n((?:  .+\\n)+)`, 'm'))![1]!;
  return Object.fromEntries([...body.matchAll(/^  ([\w-]+): "(\d+)px"$/gm)].map(match => [match[1]!.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase()), Number(match[2])]));
}

test('spacing, radius and type tokens match DESIGN.md', () => {
  const ui = new UiHarness(), { space, radius, type } = ui.load('src/ui/components.tsx');
  assert.deepEqual({ ...radius }, designTokens('rounded'));
  assert.deepEqual({ ...space }, designTokens('spacing'));
  assert.deepEqual(Object.keys(type).sort(), ['body', 'caption', 'cardTitle', 'heading', 'label', 'title']);
  assert.deepEqual([type.title.fontSize, type.heading.fontSize, type.cardTitle.fontSize, type.body.fontSize, type.label.fontSize, type.caption.fontSize], [32, 22, 20, 16, 16, 14]);
  ui.dispose();
});
test('screens take colors and corner radii from the theme', () => {
  for (const file of readdirSync('src/ui').filter(name => name.endsWith('.tsx'))) {
    const source = readFileSync(`src/ui/${file}`, 'utf8').replace(/export const colors = \{[^}]*\};/, '');
    assert.equal(source.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(/)?.[0], undefined, `${file} has a color outside the theme`);
    assert.equal(source.match(/borderRadius: \d+/)?.[0], undefined, `${file} has a corner radius outside the tokens`);
  }
});
test('Home and Household draw members with the same avatar, and no member gets the local-only color', () => {
  const ui = new UiHarness(), { HouseSignalView } = ui.load('src/ui/HouseSignalView.tsx'), { colors } = ui.load('src/ui/components.tsx');
  ui.mount(HouseSignalView, props());
  const circles = ui.nodes.filter(node => node.type === 'View').map(styleOf).filter(style => style.width && style.borderRadius === style.width / 2);
  for (const size of [28, 40]) {
    const pair = circles.filter(style => style.width === size);
    assert.deepEqual(pair.map(style => style.backgroundColor), [colors.primary, colors.paper], `${size}-unit avatars`);
    assert.equal(pair[1]!.borderColor, colors.primary);
  }
  assert.equal(circles.length, 4);
  ui.dispose();
});
test('controls ripple on Android, pull-to-refresh uses theme colors and dialogs cover the status bar', () => {
  const ui = new UiHarness(), { HouseSignalView } = ui.load('src/ui/HouseSignalView.tsx'), { colors } = ui.load('src/ui/components.tsx');
  ui.mount(HouseSignalView, props());
  const pressables = ui.nodes.filter(node => node.type === 'Pressable');
  assert.ok(pressables.length > 10);
  for (const node of pressables) assert.ok(node.props.android_ripple?.color, `${node.props.accessibilityLabel} has no ripple`);
  const primary = ui.find('Sync household'), filled = pressables.find(node => styleOf(node).backgroundColor === colors.primary);
  assert.equal(primary.props.android_ripple.color, colors.primarySoft);
  if (filled) assert.equal(filled.props.android_ripple.color, colors.primaryPressed);
  const refreshing = ui.nodes.filter(node => node.type === 'ScrollView' && node.props.refreshControl);
  assert.ok(refreshing.length > 0);
  for (const scroll of refreshing) {
    assert.deepEqual([...scroll.props.refreshControl.props.colors], [colors.primary]);
    assert.equal(scroll.props.refreshControl.props.progressBackgroundColor, colors.paper);
  }
  const dialogs = ui.nodes.filter(node => node.type === 'Modal');
  assert.ok(dialogs.length > 0);
  for (const dialog of dialogs) assert.equal(dialog.props.statusBarTranslucent, true);
  ui.dispose();
});
test('a filled button ripples in the pressed color', () => {
  const ui = new UiHarness(), { Button, colors } = ui.load('src/ui/components.tsx');
  ui.mount(Button, { title: 'Save', onPress() {} });
  assert.equal(ui.find('Save').props.android_ripple.color, colors.primaryPressed);
  ui.dispose();
});
test('the invitation code can be copied, and a failed copy says what to do instead', async () => {
  const ui = new UiHarness(), { HouseSignalView } = ui.load('src/ui/HouseSignalView.tsx');
  const input = props(); input.local.snapshot!.members.pop();
  input.invitation = { token: 'MAPLE-4821', expiresAt: '2026-11-08T12:00:00Z' } as HouseSignalViewProps['invitation'];
  ui.mount(HouseSignalView, input); ui.press('Household');
  ui.press('Copy invitation code'); await ui.settle();
  assert.deepEqual(ui.clipboard, ['MAPLE-4821']);
  assert.equal(ui.announcements.at(-1), 'Invitation code copied.');
  assert.match(ui.text(), /Invitation code copied\./);
  ui.clipboardFails = true; ui.press('Copy invitation code'); await ui.settle();
  assert.equal(ui.clipboard.length, 1);
  assert.doesNotMatch(ui.text(), /Invitation code copied\./);
  assert.match(ui.text(), /Could not copy the code\. You can select it above instead\./);
  ui.dispose();
});
test('Explore lists ready-made cards apart from the ones you name yourself', () => {
  const ui = new UiHarness(), { HouseSignalView } = ui.load('src/ui/HouseSignalView.tsx');
  ui.mount(HouseSignalView, props()); ui.press('Explore');
  const at = (node: UiNode) => ui.nodes.indexOf(node);
  const heading = (text: string) => { const found = ui.nodes.filter(node => node.props.accessibilityRole === 'header' && node.text === text); assert.equal(found.length, 1, text); return found[0]!; };
  const template = (name: string) => ui.nodes.find(node => node.type === 'Pressable' && String(node.props.accessibilityLabel).startsWith(`${name}. `))!;
  const order = [heading('Ready-made cards'), template('Plants'), template('Laundry'), template('Recycling'), heading('Make your own'), template('Custom event'), template('Custom last-done')].map(at);
  assert.ok(order.every(index => index >= 0)); assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.deepEqual(['Plants', 'Laundry', 'Recycling', 'Custom event', 'Custom last-done'].map(name => styleOf(template(name)).flexBasis), ['45%', '45%', '100%', '45%', '45%']);
  ui.window = { ...ui.window, width: 340 }; ui.render();
  assert.equal(styleOf(template('Custom event')).flexBasis, '100%');
  ui.dispose();
});
