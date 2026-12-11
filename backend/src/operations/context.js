import { AsyncLocalStorage } from 'node:async_hooks'

const actors = new AsyncLocalStorage()

export function actorContext(_request, _response, next) {
  actors.run({ actorId: null }, next)
}

export function setActor(id) {
  const context = actors.getStore()
  if (context) context.actorId = id
}

export function currentActor() {
  return actors.getStore()?.actorId ?? null
}

export function asSystem(work) {
  return actors.run({ actorId: null }, work)
}
