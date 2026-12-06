import { sessionKeyToString, type Session, type SessionKey } from '../../core/session'
import type { ToolFilter, ViewId } from '../../core/views'
import { buildListGroups, listGroup, type Grouping, type ListGroup } from './list-groups'
import type { AgentPeekApi, AppSnapshot } from '../../shared/api'

export type PaneId = 'main' | 'second'

export interface Selection {
  session: Session
  group: string
  index: number
  /** Snapshot observation only; never a claim that the source file was freshly read. */
  lastSeenAt: number | null
  sourceEpoch: number
}
export interface RendererState {
  snapshot: AppSnapshot | null
  failed: boolean
  view: ViewId
  filter: ToolFilter
  grouping: Grouping
  collapsedProjects: readonly string[]
  focusedProject: string | null
  selection: Selection | null
  secondarySelection: Selection | null
  placementVersion: number
  listSelection: Selection | null
  /** Bumped by Re-sort; the list then drops its scroll anchor and returns to the top. */
  listResetVersion: number
  /** Null while browsing; source loss retains the pane identity, not a valid action target. */
  activePane: PaneId | null
  targetGeneration: number
  targetReady: boolean
  actionError: string | null
  narrow: boolean
  roomy: boolean
  splitBrowsing: boolean
  returnPane: PaneId
  detailOpen: boolean
  sessionsHidden: boolean
  reloadPending: boolean
  reloadError: string | null
  reloadVersion: number
  settingsOpen: boolean
  searchOpen: boolean
}

/** One subscription pair per mounted app. A pushed snapshot always wins over the initial request. */
export function createSessionsStore(api: AgentPeekApi) {
  let state: RendererState = {
    snapshot: null,
    failed: false,
    view: 'active',
    filter: 'all',
    grouping: 'project',
    collapsedProjects: [],
    focusedProject: null,
    selection: null,
    secondarySelection: null,
    placementVersion: 0,
    listSelection: null,
    listResetVersion: 0,
    activePane: null,
    targetGeneration: 0,
    targetReady: false,
    actionError: null,
    narrow: false,
    roomy: true,
    splitBrowsing: false,
    returnPane: 'main',
    detailOpen: false,
    sessionsHidden: false,
    reloadPending: false,
    reloadError: null,
    reloadVersion: 0,
    settingsOpen: false,
    searchOpen: false
  }
  const listeners = new Set<() => void>()
  let disconnect: (() => void) | null = null
  // The renderer publishes only the panes its current layout actually presents.
  let visiblePanes: readonly PaneId[] = ['main']
  let targetSignature = ''
  const targetKey = (): SessionKey | null => {
    if (state.settingsOpen || state.searchOpen) return null
    if (state.secondarySelection && state.splitBrowsing) return null
    if (!state.activePane || !visiblePanes.includes(state.activePane)) return null
    if (state.narrow && !state.detailOpen) return null
    const selected = state.activePane === 'main' ? state.selection : state.secondarySelection
    return (
      state.snapshot?.sessions.find((s) => selected && sameKey(s.key, selected.session.key))?.key ??
      null
    )
  }
  const emit = (change: Partial<RendererState>) => {
    state = { ...state, ...change }
    if (change.listSelection && !change.snapshot) state = { ...state, focusedProject: null }
    // Explicit pane/row placement reveals its cursor, but snapshot refreshes never undo a collapse.
    if (
      change.listSelection &&
      !change.snapshot &&
      state.collapsedProjects.includes(change.listSelection.group)
    )
      state = {
        ...state,
        collapsedProjects: state.collapsedProjects.filter(
          (id) => id !== change.listSelection!.group
        )
      }
    const key = targetKey()
    const selected = state.activePane === 'main' ? state.selection : state.secondarySelection
    const signature = JSON.stringify([
      state.activePane,
      key,
      selected?.sourceEpoch,
      visiblePanes,
      state.settingsOpen,
      state.searchOpen,
      !!state.secondarySelection
    ])
    if (signature !== targetSignature) {
      targetSignature = signature
      const generation = state.targetGeneration + 1
      state = { ...state, targetGeneration: generation, targetReady: false }
      void api
        .setSelection(key, {
          secondPaneOpen: !state.settingsOpen && !state.searchOpen && !!state.secondarySelection
        })
        .then(
          () => {
            if (generation === state.targetGeneration) emit({ targetReady: key !== null })
          },
          () => {
            if (generation === state.targetGeneration)
              emit({ actionError: "Couldn't select session. Try again." })
          }
        )
    }
    for (const listener of listeners) listener()
  }
  const sendDetailOpen = (open: boolean) => {
    void api
      .setDetailOpen(open && !state.settingsOpen && !state.searchOpen)
      .catch(() => emit({ actionError: "Couldn't update Back. Try again." }))
  }
  // Focusing a retained pane must not reinsert its row after a view/filter change.
  const cursorForPane = (selected: Selection | null): Selection | null => {
    if (!selected) return null
    if (state.listSelection && sameKey(state.listSelection.session.key, selected.session.key))
      return state.listSelection
    const group = currentGroups(state).find((g) =>
      g.sessions.some((s) => sameKey(s.key, selected.session.key))
    )
    return group
      ? {
          ...selected,
          group: group.id,
          index: group.sessions.findIndex((s) => sameKey(s.key, selected.session.key))
        }
      : null
  }
  const store = {
    getSnapshot: () => state,
    subscribe(this: void, listener: () => void) {
      listeners.add(listener)
      if (!disconnect) {
        let active = true
        let received = false
        const receive = (snapshot: AppSnapshot) => {
          received = true
          if (!active) return
          const selection = reconcileSelection(state.selection, state.snapshot, snapshot)
          const cursor = reconcileSelection(state.listSelection, state.snapshot, snapshot)
          const listed = cursor && snapshot.sessions.find((s) => sameKey(s.key, cursor.session.key))
          // Reading panes survive transitions; list cursors must not keep finished rows in Active
          // or reinsert a restarted session into Inbox.
          const keepCursor =
            state.view === 'active'
              ? listed?.activity.state === 'running'
              : state.view === 'pinned'
                ? listed?.pinned === true
                : !(state.view === 'inbox' && listed?.activity.state === 'running')
          emit({
            snapshot,
            failed: false,
            selection,
            listSelection:
              !keepCursor || (cursor && snapshot.health[cursor.session.key.tool].state === 'off')
                ? null
                : cursor,
            secondarySelection: reconcileSelection(
              state.secondarySelection,
              state.snapshot,
              snapshot
            )
          })
        }
        const offSnapshot = api.onSnapshot(receive)
        const offCommand = api.onCommand((command) => {
          if (command === 'quick-open') {
            store.openSearch()
            return
          }
          if (command === 'resort-list') {
            store.resortList()
            return
          }
          if (state.searchOpen) return
          if (command === 'settings') {
            store.openSettings()
            return
          }
          if (state.settingsOpen) return
          if (typeof command === 'string') {
            if (command.startsWith('view:')) store.setView(command.slice(5) as ViewId)
            if (command === 'back') store.back()
          } else if (command.type === 'open-primary') store.openPane('main', command.key)
          else if (command.type === 'open-secondary') store.openSecondary(command.key)
          else if (command.type === 'close-secondary') store.closeSecondary()
        })
        void api
          .getSnapshot()
          .then((snapshot) => {
            if (!received) receive(snapshot)
          })
          .catch(() => {
            if (active && !received) emit({ failed: true })
          })
        disconnect = () => {
          active = false
          offSnapshot()
          offCommand()
          state = { ...state, targetGeneration: state.targetGeneration + 1, targetReady: false }
          targetSignature = ''
          void api.setSelection(null, { secondPaneOpen: false }).catch(() => undefined)
        }
      }
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) {
          disconnect?.()
          disconnect = null
        }
      }
    },
    openSearch(this: void) {
      if (state.settingsOpen) return
      emit({ searchOpen: true })
      sendDetailOpen(false)
    },
    closeSearch(this: void) {
      emit({ searchOpen: false })
      sendDetailOpen(state.detailOpen)
    },
    openSettings(this: void) {
      emit({ settingsOpen: true })
      sendDetailOpen(false)
    },
    closeSettings(this: void) {
      emit({ settingsOpen: false })
      sendDetailOpen(state.detailOpen)
    },
    setView(this: void, view: ViewId) {
      // Choosing the view already shown re-sorts it instead of dropping the selected row.
      if (view === state.view) store.resortList()
      else emit({ view, listSelection: null, focusedProject: null, actionError: null })
      store.showSessions()
    },
    /** Shows the live order: a held row moves to its sorted slot, or leaves if it no longer belongs. */
    resortList(this: void) {
      const cursor = state.listSelection
      const group =
        cursor &&
        currentGroups(state).find((g) => g.sessions.some((s) => sameKey(s.key, cursor.session.key)))
      emit({
        listSelection:
          cursor && group
            ? {
                ...cursor,
                group: group.id,
                index: group.sessions.findIndex((s) => sameKey(s.key, cursor.session.key))
              }
            : null,
        focusedProject: null,
        actionError: null,
        listResetVersion: state.listResetVersion + 1
      })
    },
    setFilter(this: void, filter: ToolFilter) {
      emit({ filter, listSelection: null, focusedProject: null, actionError: null })
      store.showSessions()
    },
    setGrouping(this: void, grouping: Grouping) {
      if (grouping === state.grouping) return
      const anchor = state.listSelection
      const groups = currentGroups({ ...state, grouping })
      const group =
        anchor && groups.find((g) => g.sessions.some((s) => sameKey(s.key, anchor.session.key)))
      emit({
        grouping,
        focusedProject: null,
        listSelection:
          anchor && group
            ? {
                ...anchor,
                group: group.id,
                index: group.sessions.findIndex((s) => sameKey(s.key, anchor.session.key))
              }
            : null
      })
    },
    focusProject(this: void, id: string) {
      emit({ focusedProject: id })
    },
    toggleProject(this: void, id: string) {
      if (
        state.grouping !== 'project' ||
        (!currentGroups(state).some((group) => group.id === id) &&
          !displayedGroups(state).some((group) => group.id === id))
      )
        return
      const collapsed = state.collapsedProjects.includes(id)
      emit({
        focusedProject: id,
        collapsedProjects: collapsed
          ? state.collapsedProjects.filter((key) => key !== id)
          : [...state.collapsedProjects, id],
        ...(!collapsed && state.listSelection?.group === id ? { listSelection: null } : {})
      })
    },
    setNarrow(this: void, narrow: boolean) {
      store.setLayout(narrow, !narrow)
    },
    setLayout(this: void, narrow: boolean, roomy: boolean) {
      if (state.narrow === narrow && state.roomy === roomy) return
      if (state.secondarySelection) {
        emit({ narrow, roomy, detailOpen: !roomy && !state.splitBrowsing })
        sendDetailOpen(state.detailOpen)
        return
      }
      if (state.narrow === narrow) {
        emit({ roomy })
        return
      }
      const reading = state.activePane !== null
      sendDetailOpen(narrow && reading)
      emit({
        narrow,
        roomy,
        detailOpen: narrow && reading,
        activePane: state.selection && (reading || !narrow) ? 'main' : null
      })
    },
    activate(this: void, session: Session, groups: ListGroup[]) {
      const pane = state.secondarySelection ? (state.activePane ?? state.returnPane) : 'main'
      store.select(session, groups)
      const selected = state.listSelection
      if (!selected || !sameKey(selected.session.key, session.key)) return
      const existing = pane === 'main' ? state.selection : state.secondarySelection
      const placed = existing && sameKey(existing.session.key, session.key) ? existing : selected
      emit({
        ...(pane === 'main' ? { selection: placed } : { secondarySelection: placed }),
        listSelection: selected,
        activePane: pane,
        returnPane: pane,
        splitBrowsing: false,
        detailOpen: state.secondarySelection ? !state.roomy : state.narrow,
        actionError: null
      })
      sendDetailOpen(state.detailOpen)
    },
    back(this: void) {
      if (!state.detailOpen) return
      store.showSessions()
    },
    showSessions(this: void) {
      const replacing = state.secondarySelection ? !state.roomy : state.narrow
      emit({
        sessionsHidden: false,
        detailOpen: false,
        splitBrowsing: !!state.secondarySelection && replacing,
        returnPane: state.activePane ?? state.returnPane,
        activePane: replacing ? null : state.activePane
      })
      sendDetailOpen(false)
    },
    hideSessions(this: void) {
      if (!state.selection && !state.secondarySelection) return
      const pane =
        state.activePane ??
        (state.returnPane === 'second' && state.secondarySelection
          ? 'second'
          : state.selection
            ? 'main'
            : 'second')
      emit({
        sessionsHidden: true,
        splitBrowsing: false,
        activePane: pane,
        returnPane: pane,
        detailOpen: state.secondarySelection ? !state.roomy : state.narrow
      })
      sendDetailOpen(state.detailOpen)
    },
    returnToSessions(this: void) {
      if (!state.secondarySelection || !state.splitBrowsing) return
      const pane = state.returnPane === 'main' && state.selection ? 'main' : 'second'
      emit({
        splitBrowsing: false,
        activePane: pane,
        listSelection: cursorForPane(pane === 'main' ? state.selection : state.secondarySelection),
        detailOpen: !state.roomy
      })
      sendDetailOpen(state.detailOpen)
    },
    openSecondary(this: void, key: SessionKey) {
      store.openPane('second', key)
    },
    openPane(this: void, pane: PaneId, key: SessionKey) {
      const snapshot = state.snapshot
      if (!snapshot) return
      const groups = currentGroups(state)
      const group = groups.find((g) => g.sessions.some((s) => sameKey(s.key, key)))
      const index = snapshot.sessions.findIndex((s) => sameKey(s.key, key))
      const session = snapshot.sessions[index]
      if (!session) return
      const existing = pane === 'main' ? state.selection : state.secondarySelection
      const selected =
        existing && sameKey(existing.session.key, key)
          ? existing
          : {
              session,
              group: group?.id ?? 'all',
              index: group ? group.sessions.findIndex((s) => sameKey(s.key, key)) : index,
              lastSeenAt: snapshot.takenAt,
              sourceEpoch: 0
            }
      emit({
        ...(pane === 'main' ? { selection: selected } : { secondarySelection: selected }),
        placementVersion: state.placementVersion + 1,
        listSelection: cursorForPane(selected),
        activePane: pane,
        returnPane: pane,
        splitBrowsing: false,
        detailOpen: pane === 'second' || state.secondarySelection ? !state.roomy : state.narrow,
        actionError: null
      })
      sendDetailOpen(state.detailOpen)
    },
    closeSecondary(this: void) {
      store.closePane('second')
    },
    closePane(this: void, pane: PaneId) {
      if (!state.secondarySelection) {
        // A single detail closes to the empty placeholder; nothing stays selected.
        if (pane !== 'main' || !state.selection) return
        emit({
          selection: null,
          listSelection: null,
          activePane: null,
          returnPane: 'main',
          detailOpen: false,
          actionError: null
        })
        sendDetailOpen(false)
        return
      }
      const selection = pane === 'main' ? state.secondarySelection : state.selection
      emit({
        selection,
        secondarySelection: null,
        listSelection: cursorForPane(selection),
        returnPane: 'main',
        splitBrowsing: false,
        activePane: selection && (!state.narrow || state.detailOpen) ? 'main' : null,
        detailOpen: !!selection && state.narrow && state.detailOpen
      })
      sendDetailOpen(state.detailOpen)
    },
    activatePane(this: void, pane: PaneId) {
      if (!(pane === 'main' ? state.selection : state.secondarySelection)) return
      emit({
        activePane: pane,
        returnPane: pane,
        listSelection: cursorForPane(pane === 'main' ? state.selection : state.secondarySelection),
        splitBrowsing: false,
        detailOpen: state.secondarySelection ? !state.roomy : state.narrow || state.detailOpen
      })
      sendDetailOpen(state.detailOpen)
    },
    setVisiblePanes(this: void, panes: readonly PaneId[]) {
      if (visiblePanes.join() === panes.join()) return
      visiblePanes = [...panes]
      emit({})
    },
    canAutoRead(this: void, pane: PaneId, key: SessionKey, generation: number): boolean {
      const target = targetKey()
      return (
        state.targetReady &&
        state.targetGeneration === generation &&
        state.activePane === pane &&
        target !== null &&
        sameKey(target, key)
      )
    },
    async reload(this: void) {
      if (state.reloadPending) return
      emit({ reloadPending: true, reloadError: null })
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        await Promise.race([
          api.reload(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('reload timeout')), 10_000)
          })
        ])
        // Only snapshots restore membership. Completion merely retries the current transcript.
        emit({ reloadVersion: state.reloadVersion + 1 })
      } catch {
        emit({ reloadError: "Couldn't reload sessions. Check source access, then try again." })
      } finally {
        clearTimeout(timer)
        emit({ reloadPending: false })
      }
    },
    select(this: void, session: Session, groups: ListGroup[]) {
      const pane = state.secondarySelection ? (state.activePane ?? state.returnPane) : 'main'
      const browsingSplit = !!state.secondarySelection && state.splitBrowsing
      const activePane = !browsingSplit && (!state.narrow || state.detailOpen) ? pane : null
      const group = groups.find((g) => g.sessions.some((s) => sameKey(s.key, session.key)))
      if (!group) return
      const existing = pane === 'main' ? state.selection : state.secondarySelection
      const selected =
        existing && sameKey(existing.session.key, session.key)
          ? existing
          : {
              session,
              group: group.id,
              index: group.sessions.findIndex((s) => sameKey(s.key, session.key)),
              lastSeenAt: state.snapshot?.sessions.some((s) => sameKey(s.key, session.key))
                ? state.snapshot.takenAt
                : null,
              sourceEpoch: 0
            }
      if (!state.targetReady && activePane) targetSignature = ''
      emit({
        ...(!browsingSplit
          ? pane === 'main'
            ? { selection: selected }
            : { secondarySelection: selected }
          : {}),
        listSelection:
          state.listSelection && sameKey(state.listSelection.session.key, session.key)
            ? state.listSelection
            : {
                ...selected,
                group: group.id,
                index: group.sessions.findIndex((s) => sameKey(s.key, session.key))
              },
        activePane,
        actionError: null
      })
    },
    reportActionError(this: void) {
      emit({ actionError: "Couldn't open the session menu. Try again." })
    }
  }
  return store
}
export type SessionsStore = ReturnType<typeof createSessionsStore>
export const sameKey = (a: SessionKey, b: SessionKey): boolean =>
  sessionKeyToString(a) === sessionKeyToString(b)

function reconcileSelection(
  selected: Selection | null,
  previous: AppSnapshot | null,
  snapshot: AppSnapshot
): Selection | null {
  if (!selected) return null
  const current = snapshot.sessions.find((s) => sameKey(s.key, selected.session.key))
  const wasPresent =
    previous?.sessions.some((s) => !s.unavailable && sameKey(s.key, selected.session.key)) ?? false
  return {
    ...selected,
    session:
      current ??
      (selected.session.unavailable && snapshot.health[selected.session.key.tool].state !== 'off'
        ? { ...selected.session, pinned: false }
        : selected.session),
    lastSeenAt: current && !current.unavailable ? snapshot.takenAt : selected.lastSeenAt,
    sourceEpoch:
      selected.sourceEpoch + (Boolean(current && !current.unavailable) !== wasPresent ? 1 : 0)
  }
}

/** Current membership only, excluding any retained selection. */
export function currentGroups(state: RendererState): ListGroup[] {
  return buildListGroups(state.snapshot?.sessions ?? [], state.view, state.filter, state.grouping)
}

/** Keep the selected row's slot across live changes, except when monitoring is explicitly off. */
export function displayedGroups(state: RendererState): ListGroup[] {
  const groups = currentGroups(state)
  const anchor = state.listSelection
  if (!anchor || state.snapshot?.health[anchor.session.key.tool].state === 'off') return groups
  if (
    state.view === 'active' &&
    !groups.some((g) => g.sessions.some((s) => sameKey(s.key, anchor.session.key)))
  )
    return groups
  if (state.view === 'inbox' && anchor.session.activity.state === 'running') return groups
  if (
    state.view === 'pinned' &&
    !state.snapshot?.sessions.some((s) => s.pinned && sameKey(s.key, anchor.session.key))
  )
    return groups
  for (const group of groups)
    group.sessions = group.sessions.filter((s) => !sameKey(s.key, anchor.session.key))
  let group = groups.find((g) => g.id === anchor.group)
  if (!group) {
    group = listGroup(anchor.group)
    const order = ['waiting', 'errors', 'new-replies', 'running', 'unknown', 'pinned', 'all']
    const index = groups.findIndex((g) =>
      state.grouping === 'project'
        ? g.id > anchor.group
        : order.indexOf(g.id) > order.indexOf(anchor.group)
    )
    groups.splice(index < 0 ? groups.length : index, 0, group)
  }
  group.sessions.splice(Math.min(anchor.index, group.sessions.length), 0, anchor.session)
  return groups.filter((g) => g.sessions.length > 0)
}

/** True while a held row keeps the displayed list out of its live order or membership. */
export function listOutOfOrder(
  state: RendererState,
  displayed: ListGroup[] = displayedGroups(state)
): boolean {
  const order = (groups: ListGroup[]) =>
    JSON.stringify(groups.map((g) => [g.id, g.sessions.map((s) => sessionKeyToString(s.key))]))
  return order(displayed) !== order(currentGroups(state))
}
