import {computed, shallowReactive, shallowRef} from 'vue'
import type {FurballApi, FurballSource, FurballThing} from '@type32/vertex-furball-api'

/** A thing to do with the source it's from: plain JSON, so the desk window can be sent it. */
export type Thing = Pick<FurballThing, 'id' | 'title' | 'when' | 'late'> & {
    source: string
    label: string
}

/** What the kitty is asked to do from outside: cheer, or hold up a text. `at` tells one ask from the next. */
export type Shout = { kind: 'cheer', at: number } | { kind: 'say', text: string, at: number }

// This session window's sources (other plugins' lists), and what the kitty is asked, wherever it is.
const sources = shallowReactive(new Map<string, FurballSource>())
const nudges = new Set<(text: string) => Promise<void>>()
export const shout = shallowRef<Shout>()

/** Every source's things, late ones first, each source's order kept. */
export const things = computed<Thing[]>(() => {
    const all = [...sources.values()].flatMap(s => s.items().map(({id, title, when, late}) => {
        const item: Thing = {id, title, source: s.id, label: s.label}
        if (when !== undefined) item.when = when
        if (late !== undefined) item.late = late
        return item
    }))
    return [...all.filter(t => t.late), ...all.filter(t => !t.late)]
})

/** A thing ticked or opened in the bubble, given to its source. */
export async function doThing(thing: Pick<Thing, 'source' | 'id'>, what: 'done' | 'open') {
    const source = sources.get(thing.source)
    try {
        await source?.[what]?.(thing.id)
    } catch (error) {
        console.error(`[furball] ${thing.source} ${what}:`, error)
    }
}

/** What Furball provides other plugins in this window. */
export const api: FurballApi = {
    source(source) {
        sources.set(source.id, source)
        return () => void (sources.get(source.id) === source && sources.delete(source.id))
    },
    cheer: () => void (shout.value = {kind: 'cheer', at: Date.now()}),
    nudge(text) {
        shout.value = {kind: 'say', text, at: Date.now()}
        for (const notify of [...nudges]) void notify(text)
    },
    onNudge(listener) {
        const notify = async (text: string) => {
            try {
                await listener(text)
            } catch (error) {
                console.error('[furball] onNudge:', error)
            }
        }
        nudges.add(notify)
        return () => void nudges.delete(notify)
    },
}
