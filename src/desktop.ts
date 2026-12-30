import type {PluginContext, PluginLifetime, PluginWindowHandle} from '@type32/vertex-plugin'
import {shallowRef, watch} from 'vue'
import type {Config} from './context'
import {position, toSession, type ToDesk, type ToSession} from './messages'
import {doThing, shout, things} from './things'

type Handle = PluginWindowHandle<ToDesk, ToSession>

/** One trip at a time, including while the preference, window or child listener is pending. */
export function desktop(ctx: PluginContext<Config>, lifetime: PluginLifetime) {
    const out = shallowRef(false)
    let current: Handle | undefined
    let returning = false

    function close(handle: Handle) {
        void handle.close().catch(error => {
            if (current !== handle || handle.signal.aborted) return
            returning = false
            console.error('[furball] call back:', error)
        })
    }

    function callBack() {
        if (!out.value || returning || lifetime.signal.aborted) return
        returning = true
        // Aborting the channel alone would leave the native window on the desktop.
        if (current) close(current)
    }

    function connect(handle: Handle) {
        const live = () => !lifetime.signal.aborted && !handle.signal.aborted
        const send = (message: ToDesk) => {
            if (!live()) return
            void handle.post(message).catch(error => {
                if (live()) console.error('[furball] send to desktop:', error)
            })
        }
        const stop = handle.on(message => {
            if (!live() || returning || !toSession(message)) return
            if (message.type === 'position') {
                lifetime.task(() => ctx.data.global.set({x: message.x})
                    .catch(error => console.error('[furball] save position:', error)))
            } else if (things.value.some(t => t.source === message.source && t.id === message.id)) {
                void doThing(message, message.type)
            }
        })
        const stopThings = watch(things, value => send({type: 'things', things: value}), {immediate: true})
        const stopShout = watch(shout, value => {
            if (value) send({type: 'shout', shout: value})
        }, {flush: 'sync'})
        return () => {
            stop()
            stopThings()
            stopShout()
        }
    }

    async function letOut(signal: AbortSignal) {
        if (out.value || signal.aborted) return
        out.value = true
        try {
            const place = await ctx.data.global.get()
            if (returning || signal.aborted) return
            const handle = await lifetime.run(() => ctx.windows.open<ToDesk, ToSession>('desk', {
                signal, params: {scale: Number(ctx.config.value.size), x: position(place) ? place.x : 0.5},
            }))
            if (!handle || signal.aborted || handle.signal.aborted) return
            current = handle
            if (returning) close(handle)
            if (!await handle.ready || signal.aborted || handle.signal.aborted) return
            const disconnect = lifetime.run(() => connect(handle))
            try {
                await handle.closed
            } finally {
                disconnect?.()
            }
        } catch (error) {
            if (!signal.aborted) console.error('[furball] let out:', error)
        } finally {
            current = undefined
            returning = false
            out.value = false
        }
    }

    return {out, letOut: () => lifetime.task(letOut), callBack}
}
