import type {Shout, Thing} from './things'

export type ToDesk = {type: 'things', things: Thing[]} | {type: 'shout', shout: Shout}
export type ToSession = {type: 'position', x: number} | {type: 'done' | 'open', source: string, id: string}

function record(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === 'object' && !Array.isArray(value)
}

/** Share of the usable screen width. */
export function position(value: unknown): value is {x: number} {
    return record(value) && typeof value.x === 'number' && value.x >= 0 && value.x <= 1
}

function thing(value: unknown): value is Thing {
    return record(value) && typeof value.source === 'string' && typeof value.label === 'string'
        && typeof value.id === 'string' && typeof value.title === 'string'
        && (value.when === undefined || typeof value.when === 'string')
        && (value.late === undefined || typeof value.late === 'boolean')
}

export function toDesk(value: unknown): value is ToDesk {
    if (!record(value)) return false
    if (value.type === 'things') return Array.isArray(value.things) && value.things.every(thing)
    const shout = value.shout
    return value.type === 'shout' && record(shout) && Number.isFinite(shout.at)
        && (shout.kind === 'cheer' || (shout.kind === 'say' && typeof shout.text === 'string'))
}

export function toSession(value: unknown): value is ToSession {
    if (!record(value)) return false
    if (value.type === 'position') return position(value) && Object.keys(value).length === 2
    return (value.type === 'done' || value.type === 'open') && typeof value.source === 'string'
        && typeof value.id === 'string' && Object.keys(value).length === 3
}
