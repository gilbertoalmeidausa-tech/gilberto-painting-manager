// Set required env BEFORE any module that imports ./src/env is loaded.
// DATABASE_URL must point to a disposable TEST database (never production).
process.env.NODE_ENV ||= 'test'
process.env.DATABASE_URL ||=
  'postgresql://postgres:postgres@localhost:5440/painting_test'
process.env.JWT_ACCESS_SECRET ||= 'test_access_secret_min_32_chars_padding_ok'
process.env.JWT_REFRESH_SECRET ||= 'test_refresh_secret_min_32_chars_padding_ok'
process.env.APP_URL ||= 'https://dwelpro.com'
process.env.CLIENT_URL ||= 'https://dwelpro.com'
// A dummy key so the email module takes the Resend path (fetch is mocked in tests).
process.env.RESEND_API_KEY ||= 'test_resend_key'
process.env.EMAIL_FROM ||= 'noreply@dwelpro.com'
