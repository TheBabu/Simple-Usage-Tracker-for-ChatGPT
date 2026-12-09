import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import { loadTracker } from './helpers/tracker.mjs';

const shellMarker = '[data-sidebar-navigation-root]';
const scrollMarker = '[data-app-action-sidebar-scroll]';
const scheduledNavMarker = 'nav[aria-label="Scheduled task folders"]';
const scheduledHeaderMarker = '[class~="pb-(--sidebar-scroll-header-spacing)"]';
const scheduledScrollMarker = '.overflow-y-auto';
const scheduledLayoutMarker = '.flex.flex-col.gap-4.px-row-x';
const insetParentClass = 'cgut-sidebar-inset-parent';
const activeRailDestination = '[data-app-navigation-rail] [data-sidebar-destination][aria-current="page"]';

function element(...selectors) {
  const classes = new Set();
  const attributes = {};
  return {
    selectors,
    children: [],
    visibility: 'visible',
    hasLayout: true,
    display: 'block',
    classList: {
      add: (...names) => names.forEach((name) => classes.add(name)),
      remove: (...names) => names.forEach((name) => classes.delete(name)),
      contains: (name) => classes.has(name),
      toggle: (name, force) => force ? classes.add(name) : classes.delete(name),
    },
    addEventListener() {},
    setAttribute(name, value) { attributes[name] = value; },
    getAttribute(name) { return attributes[name]; },
    replaceChildren(...children) {
      for (const child of [...this.children]) child.remove();
      this.append(...children);
    },
    append(...children) {
      for (const child of children) this.insertBefore(child, null);
    },
    get parentElement() { return this.parent ?? null; },
    get nextElementSibling() {
      return this.parent?.children[this.parent.children.indexOf(this) + 1] ?? null;
    },
    insertBefore(child, before) {
      child.remove();
      const i = before === null ? this.children.length : this.children.indexOf(before);
      assert.ok(i >= 0);
      child.parent = this;
      this.children.splice(i, 0, child);
    },
    remove() {
      if (!this.parent) return;
      this.parent.children.splice(this.parent.children.indexOf(this), 1);
      this.parent = null;
    },
    matches(selector) {
      return selector.split(', ').some((value) => this.selectors.includes(value));
    },
    closest(selector) {
      return this.matches(selector) ? this : this.parent?.closest(selector);
    },
    querySelectorAll(selector) {
      return this.children.flatMap((child) => [
        ...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector),
      ]);
    },
    querySelector(selector) {
      return this.querySelectorAll(selector)[0];
    },
    getClientRects() {
      return this.hasLayout && (this.parent?.getClientRects().length ?? 1) ? [{}] : [];
    },
  };
}

function sidebar(...pageChildren) {
  const document = element();
  document.createElement = () => element();
  document.append(...pageChildren);
  const frames = [];
  const ui = {
    el: () => element(),
    createPct: () => ({ root: element() }),
    createProgress: () => ({ root: element() }),
    UsagePanel: class {
      root = element();
      resets = element();
      resetHeading = element();
      resetList = element();
      resetStatus = element();
      note = element();
      constructor() {
        this.resets.append(this.resetHeading, this.resetList);
        this.root.append(this.resets, this.resetStatus, this.note);
      }
    },
  };
  const ctx = vm.createContext({
    CGUT: { ui }, document, chrome: { runtime: { id: 'test' }, storage: { local: { set() {} } } },
    location: { pathname: '/' },
    getComputedStyle: (node) => ({ visibility: node.visibility, display: node.display, flexDirection: 'column' }),
    requestAnimationFrame: (callback) => frames.push(callback),
    setTimeout: () => 0,
  });
  const bindings = loadTracker(ctx, [
    'findSidebarAnchor', 'usageDestination', 'onMountMutations', 'mountSidebar', 'removeSidebar', 'ensureMounted',
    'setSeparateResetsDropdown', 'setCollapsed', 'setResetsCollapsed', 'sidebar',
    'state', 'normalizeSidebarPosition', 'sidebarDropPosition', 'startSidebarDrag', 'onSidebarDragOver', 'onSidebarDrop',
  ]);
  return { ...bindings, frames, location: ctx.location };
}

test('uses the active chat scroller and skips destinations that retain it offscreen', () => {
  const shell = element(shellMarker);
  const home = element('nav[aria-label="Chat history"]');
  const scroll = element(scrollMarker);
  home.append(scroll);
  shell.append(home, element('nav[aria-label="Space"]'), element('nav[aria-label="Scheduled task folders"]'),
    element('nav[aria-label="Customize"]'));
  const otherScroll = element(scrollMarker);
  const { findSidebarAnchor } = sidebar(shell, otherScroll, element('#history'));

  assert.equal(findSidebarAnchor().node, scroll);
  assert.equal(findSidebarAnchor().mode, 'afterFirstChild');
  home.hasLayout = false;
  assert.equal(findSidebarAnchor(), null);
  home.hasLayout = true;
  scroll.visibility = 'hidden';
  assert.equal(findSidebarAnchor().node, home);
  scroll.visibility = 'visible';
  assert.equal(findSidebarAnchor().node, scroll);
});

test('keeps composer routing separate from sidebar visibility on every rail destination', () => {
  for (const name of ['home', 'codex', 'space', 'customize', 'automations', 'library', 'pull-requests']) {
    const destination = element(activeRailDestination, `[data-sidebar-destination="builtin:${name}"]`);
    const { usageDestination } = sidebar(destination);
    const expected = name === 'home' || name === 'codex' ? 'chat' : name === 'automations' ? 'scheduled' : 'other';
    assert.equal(usageDestination(), expected, name);
  }
});

test('direct links to feature tabs retain sidebar usage while the rail is loading', () => {
  const { usageDestination, location } = sidebar();
  for (const pathname of ['/space', '/spaces/one', '/plugins/one', '/skills']) {
    location.pathname = pathname;
    assert.equal(usageDestination(), 'other', pathname);
  }
  for (const pathname of ['/', '/c/one', '/codex/tasks/one']) {
    location.pathname = pathname;
    assert.equal(usageDestination(), 'chat', pathname);
  }
  for (const pathname of ['/scheduled', '/scheduled/one']) {
    location.pathname = pathname;
    assert.equal(usageDestination(), 'scheduled', pathname);
  }
});

test('chooses the active shell and skips collapsed sidebars and the icon rail', () => {
  const active = element('[data-slate-sidebar-content]');
  const inactive = element(shellMarker, '[data-app-shell-active-page="false"]');
  const rail = element('[data-app-navigation-rail]');
  const scroll = element(scrollMarker);
  rail.append(element(scrollMarker));
  active.append(rail, scroll);
  inactive.append(element(scrollMarker));
  const { findSidebarAnchor } = sidebar(active, inactive, element('#history'));

  assert.equal(findSidebarAnchor().node, scroll);
  active.selectors.push('[data-sidebar-collapsed]');
  assert.equal(findSidebarAnchor(), null);
  inactive.selectors.pop();
  assert.equal(findSidebarAnchor().node, inactive.children[0]);
});

test('keeps the legacy history and navigation fallbacks', () => {
  const nav = element('nav[aria-label="Chat history"]');
  const history = element('#history');
  nav.append(history);
  const { findSidebarAnchor } = sidebar(nav);
  assert.equal(findSidebarAnchor().node, history);
  assert.equal(findSidebarAnchor().mode, 'before');
  history.hasLayout = false;
  assert.equal(findSidebarAnchor().node, nav);
  assert.equal(findSidebarAnchor().mode, 'append');
});

test('queues a remount for sidebar visibility changes and ignores unrelated animations', () => {
  const shell = element(shellMarker);
  const retained = element();
  retained.append(element(scrollMarker));
  shell.append(retained);
  const activeTab = element(activeRailDestination);
  for (const [target, attributeName] of [[retained, 'style'], [shell, 'class'], [activeTab, 'aria-current']]) {
    const { onMountMutations, frames } = sidebar(shell, activeTab);
    onMountMutations([{ target: element(), attributeName: 'style' }]);
    assert.equal(frames.length, 0);
    onMountMutations([{ target, attributeName }]);
    assert.equal(frames.length, 1);
  }
});

test('mounts Usage and Available Resets as independent native sidebar siblings', () => {
  const shell = element(shellMarker);
  const scroll = element(scrollMarker);
  const newChat = element();
  const projects = element('[data-app-action-sidebar-section]');
  const recents = element('[data-app-action-sidebar-section]');
  scroll.append(newChat, projects, recents);
  shell.append(scroll);
  const { mountSidebar, removeSidebar, setSeparateResetsDropdown, sidebar: panel } = sidebar(shell);
  setSeparateResetsDropdown(true);
  const usage = panel.usage.root;
  const resets = panel.resets.root;

  mountSidebar();
  assert.deepEqual(scroll.children, [newChat, usage, resets, projects, recents]);
  // Already mounted: don't move either section or trigger another mutation.
  const insertBefore = scroll.insertBefore;
  scroll.insertBefore = () => assert.fail('Unexpected remount');
  mountSidebar();
  scroll.insertBefore = insertBefore;

  // ChatGPT can replace the scroller or omit the New chat row.
  const replacement = element(scrollMarker);
  replacement.append(projects, recents);
  scroll.remove();
  shell.append(replacement);
  mountSidebar();
  assert.deepEqual(replacement.children, [usage, resets, projects, recents]);
  replacement.hasLayout = false;
  mountSidebar();
  assert.deepEqual(replacement.children, [projects, recents]);
  replacement.hasLayout = true;
  mountSidebar();
  removeSidebar();
  assert.deepEqual(replacement.children, [projects, recents]);
});

test('mounts both sidebar sections in the legacy history fallback', () => {
  const nav = element('nav[aria-label="Chat history"]');
  const history = element('#history');
  nav.append(history);
  const { mountSidebar, setSeparateResetsDropdown, sidebar: panel } = sidebar(nav);
  setSeparateResetsDropdown(true);
  mountSidebar();
  assert.deepEqual(nav.children, [panel.usage.root, panel.resets.root, history]);
  history.hasLayout = false;
  mountSidebar();
  assert.deepEqual(nav.children, [history, panel.usage.root, panel.resets.root]);
});


test('defaults to a single Usage section and preserves reset rows when switching layouts', () => {
  const shell = element(shellMarker);
  const scroll = element(scrollMarker);
  const projects = element('[data-app-action-sidebar-section]');
  scroll.append(projects);
  shell.append(scroll);
  const { mountSidebar, removeSidebar, setSeparateResetsDropdown, setCollapsed, setResetsCollapsed, sidebar: view } = sidebar(shell);
  const { usage, panel } = view;
  const row = element();
  panel.resetList.append(row);

  mountSidebar();
  assert.deepEqual(scroll.children, [usage.root, projects]);
  assert.equal(panel.resets.parentElement, panel.root);
  assert.deepEqual(panel.resets.children, [panel.resetHeading, panel.resetList]);
  assert.equal(panel.resetStatus.parentElement, panel.root);
  assert.equal(view.resets, null);
  setCollapsed(true);
  assert.equal(usage.body.hidden, true);
  setResetsCollapsed(true);

  setSeparateResetsDropdown(true);
  mountSidebar();
  assert.deepEqual(scroll.children, [usage.root, panel.resets, projects]);
  assert.equal(view.resets.root, panel.resets);
  assert.equal(view.resets.body.hidden, true);
  assert.equal(view.resets.header.getAttribute('aria-expanded'), 'false');
  assert.equal(panel.resetList.parentElement, view.resets.body);
  assert.equal(panel.resetStatus.parentElement, view.resets.body);
  assert.equal(panel.resetList.children[0], row);
  setResetsCollapsed(false);
  assert.equal(view.resets.body.hidden, false);
  assert.equal(usage.body.hidden, true);

  // Expiration/redemption can hide the reset section even when the independent dropdown is open.
  panel.resets.hidden = true;
  setSeparateResetsDropdown(false);
  mountSidebar();
  assert.deepEqual(scroll.children, [usage.root, projects]);
  assert.equal(panel.resets.hidden, true);
  assert.equal(panel.resets.classList.contains('cgut-sidebar'), false);
  assert.deepEqual(panel.resets.children, [panel.resetHeading, panel.resetList]);
  assert.deepEqual(panel.root.children, [panel.resets, panel.resetStatus, panel.note]);
  assert.equal(panel.resetList.children[0], row);
  assert.equal(usage.body.hidden, true);
  removeSidebar();
  assert.deepEqual(scroll.children, [projects]);
  assert.equal(panel.resets.parentElement, panel.root);
  mountSidebar();
  assert.deepEqual(scroll.children, [usage.root, projects]);
  setSeparateResetsDropdown(true);
  mountSidebar();
  assert.equal(panel.resets.hidden, true);
  assert.equal(view.resets.body.hidden, false);
});

test('places Usage above nested conversation sections in Home and Codex', () => {
  for (const destination of ['home', 'codex']) {
    const rail = element(activeRailDestination, `[data-sidebar-destination="builtin:${destination}"]`);
    const shell = element(shellMarker);
    const scroll = element(scrollMarker);
    const group = element();
    const newChat = element();
    const projects = element('[data-app-action-sidebar-section]');
    const recents = element('[data-app-action-sidebar-section]');
    group.append(newChat, projects, recents);
    scroll.append(group);
    shell.append(scroll);
    const { mountSidebar, sidebar: panel, setSeparateResetsDropdown } = sidebar(rail, shell);
    mountSidebar();
    assert.deepEqual(group.children, [newChat, panel.usage.root, projects, recents]);
    setSeparateResetsDropdown(true);
    mountSidebar();
    assert.deepEqual(group.children, [newChat, panel.usage.root, panel.resets.root, projects, recents]);

    // A retained sidebar can move the native sections under a new wrapper on navigation.
    const replacement = element();
    replacement.append(projects, recents);
    group.remove();
    scroll.append(replacement);
    mountSidebar();
    assert.deepEqual(replacement.children, [panel.usage.root, panel.resets.root, projects, recents]);
  }
});

test('does not anchor to hidden native sidebar sections', () => {
  const scroll = element(scrollMarker);
  const hiddenGroup = element();
  hiddenGroup.hasLayout = false;
  hiddenGroup.append(element('[data-app-action-sidebar-section]'));
  const visibleGroup = element();
  const projects = element('[data-app-action-sidebar-section]');
  visibleGroup.append(projects);
  scroll.append(hiddenGroup, visibleGroup);
  const { mountSidebar, sidebar: panel } = sidebar(scroll);
  mountSidebar();
  assert.deepEqual(visibleGroup.children, [panel.usage.root, projects]);
});


test('mounts in the native section layout when New chat is in the fixed header', () => {
  const shell = element(shellMarker);
  const header = element();
  const newChat = element();
  const scroll = element(scrollMarker);
  const layout = element();
  layout.display = 'flex';
  const outerWrapper = element();
  const innerWrapper = element();
  const spacer = element();
  const projectsWrapper = element();
  const recentsWrapper = element();
  const projects = element('[data-app-action-sidebar-section]');
  const recents = element('[data-app-action-sidebar-section]');
  header.append(newChat);
  projectsWrapper.append(projects);
  recentsWrapper.append(recents);
  innerWrapper.append(spacer, projectsWrapper, recentsWrapper);
  outerWrapper.append(innerWrapper);
  layout.append(outerWrapper);
  scroll.append(layout);
  shell.append(header, scroll);
  const { mountSidebar, setSeparateResetsDropdown, sidebar: panel } = sidebar(shell);
  mountSidebar();
  assert.deepEqual(shell.children, [header, scroll]);
  assert.deepEqual(scroll.children, [layout]);
  assert.deepEqual(layout.children, [panel.usage.root, outerWrapper]);
  setSeparateResetsDropdown(true);
  mountSidebar();
  assert.deepEqual(layout.children, [panel.usage.root, panel.resets.root, outerWrapper]);
});

// Scheduled uses a different scroll component from Home and Codex. Its section layout
// is a padded flex column, following the fixed header which contains the New task action.
function scheduledView(...sections) {
  const nav = element(scheduledNavMarker);
  const header = element(scheduledHeaderMarker, `${scheduledNavMarker} ${scheduledHeaderMarker}`);
  const newTask = element();
  const scroll = element(scheduledScrollMarker, `${scheduledNavMarker} ${scheduledScrollMarker}`);
  const layout = element(scheduledLayoutMarker, `${scheduledNavMarker} ${scheduledLayoutMarker}`);
  layout.display = 'flex';
  header.append(newTask);
  layout.append(...sections);
  scroll.append(layout);
  nav.append(header, scroll);
  return { nav, header, newTask, scroll, layout };
}

test('places the same Usage panel just under New task and before Active tasks', () => {
  const active = element();
  const paused = element();
  const { nav, header, newTask, scroll, layout } = scheduledView(active, paused);
  const shell = element(shellMarker);
  const retainedHomeScroll = element(scrollMarker);
  shell.append(nav, retainedHomeScroll);
  const rail = element(activeRailDestination, '[data-sidebar-destination="builtin:automations"]');
  const { ensureMounted, mountSidebar, setSeparateResetsDropdown, setCollapsed, sidebar: view } = sidebar(rail, shell);
  // The retained conversation scroller must not take precedence, even if it has layout.
  ensureMounted();
  assert.deepEqual(header.children, [newTask]);
  assert.deepEqual(nav.children, [header, scroll]);
  assert.deepEqual(scroll.children, [layout]);
  assert.deepEqual(layout.children, [view.usage.root, active, paused]);
  assert.ok(view.usage.root.classList.contains(insetParentClass));
  assert.equal(view.panel.resets.parentElement, view.panel.root);
  assert.deepEqual(retainedHomeScroll.children, []);

  setSeparateResetsDropdown(true);
  mountSidebar();
  assert.deepEqual(layout.children, [view.usage.root, view.resets.root, active, paused]);
  assert.ok(view.resets.root.classList.contains(insetParentClass));
  setCollapsed(true);
  mountSidebar();
  assert.equal(view.usage.body.hidden, true);
  const insertBefore = layout.insertBefore;
  layout.insertBefore = () => assert.fail('Unexpected remount');
  mountSidebar();
  layout.insertBefore = insertBefore;

  setSeparateResetsDropdown(false);
  mountSidebar();
  assert.deepEqual(layout.children, [view.usage.root, active, paused]);
  assert.equal(view.panel.resets.classList.contains(insetParentClass), false);
});

test('handles Scheduled direct links, empty lists, replacements and navigation back to Home', () => {
  const { nav, scroll, layout } = scheduledView();
  const shell = element(shellMarker);
  const homeScroll = element(scrollMarker);
  const newChat = element();
  const projects = element('[data-app-action-sidebar-section]');
  homeScroll.append(newChat, projects);
  shell.append(homeScroll, nav);
  const { location, mountSidebar, sidebar: view, setSeparateResetsDropdown } = sidebar(shell);
  setSeparateResetsDropdown(true);
  location.pathname = '/scheduled';
  mountSidebar();
  assert.deepEqual(layout.children, [view.usage.root, view.resets.root]);

  // The task list isn't always present while the selected destination loads.
  layout.remove();
  mountSidebar();
  assert.deepEqual(homeScroll.children, [newChat, projects]);
  assert.equal(view.usage.root.parentElement, null);
  const replacement = element(scheduledLayoutMarker);
  replacement.display = 'flex';
  scroll.append(replacement);
  mountSidebar();
  assert.deepEqual(replacement.children, [view.usage.root, view.resets.root]);
  nav.hasLayout = false;
  mountSidebar();
  assert.deepEqual(replacement.children, []);

  location.pathname = '/';
  mountSidebar();
  assert.deepEqual(homeScroll.children, [newChat, view.usage.root, view.resets.root, projects]);
  assert.equal(view.usage.root.classList.contains(insetParentClass), false);
  assert.equal(view.resets.root.classList.contains(insetParentClass), false);
  location.pathname = '/space';
  mountSidebar();
  assert.deepEqual(homeScroll.children, [newChat, view.usage.root, view.resets.root, projects]);
});

test('queues a remount when the Scheduled header, list or retained view changes visibility', () => {
  const { nav, header, scroll, layout } = scheduledView();
  for (const target of [nav, header, scroll, layout]) {
    const { onMountMutations, frames } = sidebar(nav);
    onMountMutations([{ target, attributeName: 'style' }]);
    assert.equal(frames.length, 1);
  }
});


test('keeps the same shared Usage section on all destinations and the Codex switch', () => {
  const rail = element(activeRailDestination);
  const shell = element(shellMarker);
  const scroll = element(scrollMarker);
  const projects = element('[data-app-action-sidebar-section]');
  scroll.append(projects);
  shell.append(scroll);
  const { mountSidebar, location, sidebar: view } = sidebar(rail, shell);
  for (const destination of ['home', 'codex', 'space', 'skills', 'automations', 'library', 'pull-requests']) {
    rail.selectors = [activeRailDestination, `[data-sidebar-destination="builtin:${destination}"]`];
    mountSidebar();
    assert.deepEqual(scroll.children, [view.usage.root, projects], destination);
  }
  rail.remove();
  for (const pathname of ['/space', '/plugins', '/scheduled', '/codex', '/']) {
    location.pathname = pathname;
    mountSidebar();
    assert.deepEqual(scroll.children, [view.usage.root, projects], pathname);
  }
});

test('moves Usage relative to native section wrappers and restores the position after replacements', () => {
  const shell = element(shellMarker);
  const scroll = element(scrollMarker);
  const layout = element();
  layout.display = 'flex';
  const group = element();
  scroll.getBoundingClientRect = () => ({ left: 0, right: 340, top: 0, bottom: 600 });
  const makeSection = (heading) => {
    const wrapper = element('[data-section]');
    const section = element('[data-app-action-sidebar-section]', '[data-app-action-sidebar-section-heading]');
    section.setAttribute('data-app-action-sidebar-section-heading', heading);
    section.getBoundingClientRect = () => ({ top: heading === 'Projects' ? 100 : 170, height: 36 });
    wrapper.append(section);
    return { wrapper, section };
  };
  const projects = makeSection('Projects');
  const recents = makeSection('Recents');
  group.append(projects.wrapper, recents.wrapper);
  layout.append(group);
  scroll.append(layout);
  shell.append(scroll);
  const { mountSidebar, state, sidebar: view, setSeparateResetsDropdown, normalizeSidebarPosition,
    sidebarDropPosition, startSidebarDrag, onSidebarDragOver, onSidebarDrop } = sidebar(shell);
  mountSidebar();
  assert.deepEqual(layout.children, [group]);
  assert.deepEqual(group.children, [view.usage.root, projects.wrapper, recents.wrapper]);
  const event = { button: 0, pointerId: 1, clientX: 100, clientY: 60,
    preventDefault() {}, stopPropagation() {} };
  assert.equal(sidebarDropPosition(scroll, 105).heading, 'Projects');
  assert.equal(sidebarDropPosition(scroll, 145).heading, 'Recents');
  assert.equal(sidebarDropPosition(scroll, 250).side, 'after');
  // A native drag alone cannot reorder Usage.
  onSidebarDrop(event);
  assert.equal(state.sidebarPosition, null);
  startSidebarDrag(event);
  const drop = { ...event, clientY: 145 };
  onSidebarDragOver(drop);
  assert.ok(recents.wrapper.classList.contains('cgut-drop-before'));
  onSidebarDrop(drop);
  assert.equal(recents.wrapper.classList.contains('cgut-drop-before'), false);
  assert.equal(state.sidebarPosition.heading, 'Recents');
  assert.equal(state.sidebarPosition.side, 'before');
  assert.deepEqual(group.children, [projects.wrapper, view.usage.root, recents.wrapper]);
  setSeparateResetsDropdown(true);
  mountSidebar();
  assert.deepEqual(group.children, [projects.wrapper, view.usage.root, view.resets.root, recents.wrapper]);
  const insertBefore = group.insertBefore;
  group.insertBefore = () => assert.fail('Unexpected remount');
  mountSidebar();
  group.insertBefore = insertBefore;
  // Native reorder: follow the saved relative heading without moving native sections.
  group.append(projects.wrapper);
  mountSidebar();
  assert.deepEqual(group.children, [view.usage.root, view.resets.root, recents.wrapper, projects.wrapper]);
  // A removed/hidden anchor temporarily falls back to the first native wrapper, then returns.
  recents.wrapper.remove();
  mountSidebar();
  assert.deepEqual(group.children, [view.usage.root, view.resets.root, projects.wrapper]);
  const replacement = makeSection('Recents');
  group.append(replacement.wrapper);
  mountSidebar();
  assert.deepEqual(group.children, [projects.wrapper, view.usage.root, view.resets.root, replacement.wrapper]);
  assert.equal(normalizeSidebarPosition({ heading: 'Projects', side: 'invalid' }), null);
});
