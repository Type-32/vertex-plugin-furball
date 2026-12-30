<script setup lang="ts">
/**
 * The kitty out on the desktop (`ownWindows` `desk`, bare): a window twice its size that follows it around the
 * screen's usable part, on whose bottom edge it walks; taller and wider while its bubble is open. The session window
 * sends the current list and new requests. Only the session acts on a tick, an open or a change of position.
 */
import type {WindowProps} from '@type32/vertex-plugin'
import {onBeforeUnmount, onMounted, shallowRef, watch} from 'vue'
import {context} from './context'
import {position, toDesk, type ToDesk, type ToSession} from './messages'
import {CELL} from './pet/draw'
import type {Desk} from './pet/stage'
import PetView from './PetView.vue'
import type {Shout, Thing} from './things'

const props = defineProps<WindowProps<ToDesk, ToSession>>()
const ctx = context()
const mounted = new AbortController()
const signal = AbortSignal.any([mounted.signal, props.channel.signal, ctx.lifetime.signal])
const scale = props.params.scale === 2 || props.params.scale === 4 ? props.params.scale : 3
const size = CELL * scale
const desk = shallowRef<Desk>()
const things = shallowRef<Thing[]>([])
const shout = shallowRef<Shout>()

function report(error: unknown) {
    if (!signal.aborted) console.error('[furball] desktop:', error)
}

function post(message: ToSession) {
    if (!signal.aborted) void props.channel.post(message).catch(report)
}

const stopTop = watch(() => ctx.config.value.onTop, on => {
    if (!signal.aborted) void props.window.setAlwaysOnTop(on).catch(report)
}, {immediate: true})
signal.addEventListener('abort', () => {
    stopTop()
    desk.value = undefined
}, {once: true})
onBeforeUnmount(() => mounted.abort())

onMounted(async () => {
    if (signal.aborted) return
    try {
        await props.window.setSize(size * 2, size * 2)
        if (signal.aborted) return
        const area = await props.window.workArea()
        if (!signal.aborted) desk.value = {area, move: props.window.setPosition}
    } catch (error) {
        report(error)
        if (!signal.aborted) await props.window.close().catch(report)
    }
})

/** Once the kitty is drawn: put it where it last sat, and tell where it settles, now and then. */
function started(stage: { pet: { x: number, grounded: boolean, state: string } }) {
    if (signal.aborted || !desk.value) return
    const {width} = desk.value.area
    stage.pet.x = (position(props.params) ? props.params.x : 0.5) * width
    const stop = props.channel.on(message => {
        if (signal.aborted || !toDesk(message)) return
        if (message.type === 'things') things.value = message.things
        else shout.value = message.shout
    })
    let told = Math.round(stage.pet.x)
    const timer = setInterval(() => {
        const x = Math.round(stage.pet.x)
        if (!stage.pet.grounded || stage.pet.state === 'walk' || x === told) return
        const message = {type: 'position', x: x / width} as const
        if (!position(message)) return
        told = x
        post(message)
    }, 2000)
    signal.addEventListener('abort', () => {
        stop()
        clearInterval(timer)
    }, {once: true})
}

function bubble(height: number | undefined) {
    if (signal.aborted) return
    void props.window.setSize(height ? Math.max(size * 2, 272) : size * 2, size * 2 + (height ?? 0)).catch(report)
}
</script>

<template>
  <PetView
    v-if="desk"
    :scale="scale"
    :things="things"
    :shout="shout"
    :desk="desk"
    @started="started"
    @done="thing => post({type: 'done', source: thing.source, id: thing.id})"
    @open="thing => post({type: 'open', source: thing.source, id: thing.id})"
    @bubble="bubble"
  />
</template>
