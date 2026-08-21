export type Perms = {
  view: boolean
  input: boolean
  clipboardIn: boolean
  clipboardOut: boolean
}

export const FULL_PERMS: Perms = {
  view: true,
  input: true,
  clipboardIn: true,
  clipboardOut: true,
}

export const VIEW_PERMS: Perms = {
  view: true,
  input: false,
  clipboardIn: false,
  clipboardOut: false,
}
