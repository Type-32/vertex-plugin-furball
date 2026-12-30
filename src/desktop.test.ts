/// <reference lib="es2024.promise" />
import {expect, it, spyOn} from 'bun:test'
import type {PluginContext, PluginLifetime, PluginWindowHandle} from '@type32/vertex-plugin'
import {effectScope, nextTick, onScopeDispose, shallowRef} from 'vue'
import type {Config} from './context'
import {desktop} from './desktop'
import {toDesk, type ToDesk, type ToSession} from './messages'
import {api, shout} from './things'

function windowHandle() {
    const controller = new AbortController()
    const ready = Promise.withResolvers<boolean>()
    const closed = Promise.withResolvers<void>()
    const first = Promise.withResolvers<void>()
    const sent: ToDesk[] = []
    const listeners = new Set<(message: ToSession) => void>()
    const handle: PluginWindowHandle<ToDesk, ToSession> = {
        signal: controller.signal, ready: ready.promise, closed: closed.promise,
        async focus() {},
        async close() {
            controller.abort()
            ready.resolve(false)
            closed.resolve()
        },
        async post(message) {
            sent.push(message)
            first.resolve()
        },
        on(listener) {
            listeners.add(listener)
            return () => listeners.delete(listener)
        },
    }
    return {handle, ready, sent, listeners, first: first.promise}
}

function session(get: () => Promise<unknown> = async () => ({x: 0.2})) {
    const controller = new AbortController()
    const scope = effectScope()
    const tasks: Promise<unknown>[] = []
    const lifetime: PluginLifetime = {
        signal: controller.signal,
        run: fn => scope.run(fn),
        onDispose: fn => scope.run(() => onScopeDispose(fn)),
        task(fn) {
            if (!controller.signal.aborted) tasks.push(Promise.resolve(fn(controller.signal)))
        },
    }
    const opened = Promise.withResolvers<AbortSignal>()
    const opening = Promise.withResolvers<PluginWindowHandle<ToDesk, ToSession>>()
    const params: unknown[] = []
    const writes: unknown[] = []
    const ctx = {
        config: {value: {size: '3'}},
        data: {global: {get, async set(value: unknown) { writes.push(value) }}},
        windows: {
            open(_: string, options: {signal: AbortSignal, params: unknown}) {
                params.push(options.params)
                opened.resolve(options.signal)
                return opening.promise
            },
        },
    } as unknown as PluginContext<Config>
    const desk = desktop(ctx, lifetime)
    return {
        ...desk, opened: opened.promise, opening, params, writes,
        start() {
            desk.letOut()
            return tasks.at(-1)!
        },
        stop() {
            controller.abort()
            scope.stop()
        },
    }
}

it('does not open after session disposal during a read, or save a default when the read fails', async () => {
    const read = Promise.withResolvers<unknown>()
    const pending = session(() => read.promise)
    const done = pending.start()
    pending.stop()
    read.resolve({x: 0.4})
    await done
    expect(pending.params).toEqual([])

    const error = new Error('locked')
    const log = spyOn(console, 'error').mockImplementation(() => {})
    const locked = session(async () => { throw error })
    try {
        await locked.start()
        expect(log.mock.calls[0]?.at(-1)).toBe(error)
        expect(locked.params).toEqual([])
        expect(locked.writes).toEqual([])
        expect(locked.out.value).toBe(false)
    } finally {
        locked.stop()
        log.mockRestore()
    }
})

it('calls back a pending native window once obtained, without waiting for its child to listen', async () => {
    const owner = session()
    const child = windowHandle()
    const done = owner.start()
    await owner.opened
    await owner.start()
    owner.callBack()
    owner.opening.resolve(child.handle)
    await done
    expect(owner.params).toEqual([{scale: 3, x: 0.2}])
    expect(child.handle.signal.aborted).toBe(true)
    expect(child.listeners.size).toBe(0)
    expect(child.sent).toEqual([])
    expect(owner.out.value).toBe(false)
    owner.stop()
})

it('does not connect a late open or a window closed before readiness', async () => {
    for (const stopSession of [true, false]) {
        const owner = session()
        const child = windowHandle()
        const done = owner.start()
        const signal = await owner.opened
        if (stopSession) {
            owner.stop()
            expect(signal.aborted).toBe(true)
        }
        owner.opening.resolve(child.handle)
        await Promise.resolve()
        if (stopSession) child.ready.resolve(true)
        else await child.handle.close()
        await done
        expect(child.listeners.size).toBe(0)
        expect(child.sent).toEqual([])
        expect(owner.out.value).toBe(false)
        owner.stop()
    }
})

it('sends only current public items at readiness, handles live requests and never replays them', async () => {
    const previous = shout.value
    const items = shallowRef([{id: 'a', title: 'A', privateNote: 'local only'}])
    const actions: string[] = []
    const remove = api.source({
        id: 'tasks', label: 'Tasks', items: () => items.value,
        done: id => actions.push(`done:${id}`), open: id => actions.push(`open:${id}`),
    })
    const owner = session()
    const child = windowHandle()
    try {
        const done = owner.start()
        await owner.opened
        owner.opening.resolve(child.handle)
        await Promise.resolve()
        api.nudge('before ready')
        items.value = [{id: 'b', title: 'B', privateNote: 'secret'}]
        expect(child.sent).toEqual([])
        child.ready.resolve(true)
        await child.first
        const snapshot: ToDesk = {type: 'things', things: [{source: 'tasks', label: 'Tasks', id: 'b', title: 'B'}]}
        expect(child.sent).toEqual([snapshot])
        const receive = [...child.listeners][0]!
        const task = {source: 'tasks', id: 'b'}
        for (const message of [null, {done: task}, {type: 'open', id: 42, source: 'tasks'},
            {type: 'done', ...task, x: 0.3}, {type: 'done', source: 'tasks', id: 'a'},
            ...[-0.1, 1.1, NaN, Infinity, '0.6'].map(x => ({type: 'position', x})),
        ]) receive(message as ToSession)
        expect(owner.writes).toEqual([])
        expect(actions).toEqual([])
        receive({type: 'position', x: 0.8})
        receive({type: 'open', ...task})
        receive({type: 'done', ...task})
        expect(owner.writes).toEqual([{x: 0.8}])
        api.cheer()
        expect(child.sent[1]).toMatchObject({type: 'shout', shout: {kind: 'cheer'}})
        await child.handle.close()
        await done
        expect(child.listeners.size).toBe(0)
        receive({type: 'done', ...task})
        api.nudge('while closed')
        items.value = []
        await nextTick()
        expect(child.sent).toHaveLength(2)
        const next = session()
        const reopened = windowHandle()
        const finish = next.start()
        await next.opened
        next.opening.resolve(reopened.handle)
        reopened.ready.resolve(true)
        await reopened.first
        expect(reopened.sent).toEqual([{type: 'things', things: []}])
        expect(actions).toEqual(['open:b', 'done:b'])
        await reopened.handle.close()
        await finish
        next.stop()
    } finally {
        owner.stop()
        remove()
        shout.value = previous
    }
})

it('rejects malformed snapshots and shouts before the child renders them', () => {
    const thing = {source: 'tasks', label: 'Tasks', id: 'a', title: 'A', when: 'Today', late: true}
    expect(toDesk({type: 'things', things: [thing]})).toBe(true)
    expect(toDesk({type: 'shout', shout: {kind: 'say', text: 'Hi', at: 1}})).toBe(true)
    for (const bad of [null, [], {}, {...thing, when: false}, {...thing, late: 'no'}, {...thing, title: 0}]) {
        expect(toDesk({type: 'things', things: [thing, bad]})).toBe(false)
    }
    for (const shout of [{kind: 'say', at: 1}, {kind: 'cheer', at: NaN}, {kind: 'other', at: 1}]) {
        expect(toDesk({type: 'shout', shout})).toBe(false)
    }
})
