/** Which mask is being worked on, shared by the inspector and the outline over the preview. */
import { create } from 'zustand'

export const useMaskChoice = create<{ index: number; outline: boolean }>()(() => ({ index: 0, outline: true }))
