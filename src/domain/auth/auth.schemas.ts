import { z } from "zod"

// P3 item 18: e-mail é normalizado (espaços das pontas removidos e caixa
// baixa) antes de validar — colar " usuario@exemplo.com " não é erro do
// usuário. Só espaços conta como vazio ("obrigatório"), não como formato
// inválido. O mesmo schema vale para login, cadastro e recuperação, para a
// conta ser sempre procurada/criada com o mesmo endereço.
const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, "O e-mail é obrigatório.")
  .email("E-mail inválido.")

export const loginSchema = z.object({
  email: emailSchema,
  // Regra de tamanho já existente (mínimo 6, igual ao cadastro); o min(1)
  // só dá mensagem própria para senha vazia, sem inventar regra nova.
  password: z
    .string()
    .min(1, "A senha é obrigatória.")
    .min(6, "A senha deve ter pelo menos 6 caracteres."),
})

export type LoginInput = z.infer<typeof loginSchema>

export const registerSchema = z
  .object({
    name: z.string().min(3, "O nome deve ter pelo menos 3 caracteres."),
    email: emailSchema,
    password: z.string().min(6, "A senha deve ter pelo menos 6 caracteres."),
    confirmPassword: z.string().min(6, "Confirme sua senha."),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "As senhas não coincidem.",
    path: ["confirmPassword"],
  })

export type RegisterInput = z.infer<typeof registerSchema>

export const forgotPasswordSchema = z.object({
  email: emailSchema,
})

export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>

export const resetPasswordSchema = z
  .object({
    password: z.string().min(6, "A senha deve ter pelo menos 6 caracteres."),
    confirmPassword: z.string().min(6, "Confirme sua senha."),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "As senhas não coincidem.",
    path: ["confirmPassword"],
  })

export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>
