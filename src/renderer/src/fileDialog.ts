export const FILE_INPUT_ID = 'file-input'

/** Must be called from a click or key press. */
export const openFileDialog = (): void => document.getElementById(FILE_INPUT_ID)?.click()
