import { tint } from './tint'
const port = self as unknown as { postMessage: (value: unknown, transfer: Transferable[]) => void }
self.onmessage = ({ data: { id, frame, lake } }) => {
  tint(frame.data, lake)
  port.postMessage({ id, frame }, [frame.data.buffer])
}
