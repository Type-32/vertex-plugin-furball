import {expect, it, spyOn} from 'bun:test'
import {api, shout} from './things'

it('commits the nudge before notifying in order, despite vetoes, throws and rejections', async () => {
    const previous = shout.value
    const log = spyOn(console, 'error').mockImplementation(() => {})
    const seen: string[] = []
    const thrown = new Error('sync')
    const rejected = new Error('async')
    const stop = [
        api.onNudge(text => {
            if (shout.value?.kind === 'say') seen.push(`${text}:${shout.value.text}`)
            return false
        }),
        api.onNudge(() => { throw thrown }),
        api.onNudge(async () => { throw rejected }),
        api.onNudge(text => seen.push(`last:${text}`)),
    ]
    try {
        api.nudge('Stretch')
        expect(seen).toEqual(['Stretch:Stretch', 'last:Stretch'])
        expect(shout.value).toMatchObject({kind: 'say', text: 'Stretch'})
        await Promise.resolve()
        expect(log.mock.calls.map(args => args.at(-1))).toEqual([thrown, rejected])
        for (const remove of stop) remove()
        api.nudge('Walk')
        expect(seen).toEqual(['Stretch:Stretch', 'last:Stretch'])
    } finally {
        for (const remove of stop) remove()
        log.mockRestore()
        shout.value = previous
    }
})
