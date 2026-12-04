import { ALL_FORMATS, BlobSource, Input, UrlSource } from 'mediabunny'
import type { Source } from '../model/protocol'

export const createInput = (source: Source): Input =>
  new Input({ source: typeof source === 'string' ? new UrlSource(source) : new BlobSource(source), formats: ALL_FORMATS })
