import { EventEnvelope, publishEventStatus } from '@media-matrix/media-common'
export function publishCompletedEvent(input: {event_id:string,timestamp:string,status:string,payload:Record<string,unknown>}) {
  return EventEnvelope.parse({
    event_id:input.event_id,
    timestamp:input.timestamp,
    source:'media-manager',
    channel:'publish.completed',
    payload:{ ...input.payload, status:publishEventStatus(input.status) },
  })
}
