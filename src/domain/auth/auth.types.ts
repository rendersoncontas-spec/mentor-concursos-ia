export interface User {
  id: string
  email: string
  name?: string
  role?: string
}

export type AuthErrorCode =
  | "UNCONFIRMED_EMAIL"
  | "ALREADY_REGISTERED"
  | "INVALID_CREDENTIALS"
  | "RATE_LIMITED"
  | "NETWORK_ERROR"
  | "UNKNOWN_ERROR"

export interface AuthResponse<T = void> {
  success: boolean
  error?: string
  code?: AuthErrorCode
  data?: T
}
