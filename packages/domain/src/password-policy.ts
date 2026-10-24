export const minimumPasswordLength = 15;
// A small local denylist of obvious passwords, not a breached-password database.
const obvious = new Set([
  "passwordpassword",
  "password123456789",
  "qwertyuiopasdfgh",
  "qwertyuiopasdfghjkl",
  "123456789012345",
  "1234567890123456",
  "12345678901234567890",
  "correcthorsebatterystaple",
  "letmeinletmein123",
  "iloveyouiloveyou",
  "adminadminadmin",
]);
export function passwordPolicyError(password: string): string | null {
  if (Array.from(password).length < minimumPasswordLength)
    return "Пароль должен содержать не менее 15 символов. Можно использовать фразу.";
  if (password.length > 256)
    return "Пароль слишком длинный: максимум 256 символов.";
  if (
    obvious.has(password.toLowerCase()) ||
    /^([\s\S]{1,4})\1+$/u.test(password)
  )
    return "Выберите менее предсказуемый пароль или длинную фразу.";
  return null;
}
