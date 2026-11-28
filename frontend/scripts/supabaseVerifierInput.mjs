const diagnoses = new Map([
  ['invalid_credentials', 'Credentials rejected. Check the test email and enter the password again.'],
  ['email_not_confirmed', 'The account email is not confirmed.'],
  ['over_request_rate_limit', 'Auth rate limit reached. Wait before retrying.'],
  ['over_email_send_rate_limit', 'Auth email rate limit reached. Wait before retrying.'],
  ['over_sms_send_rate_limit', 'Auth SMS rate limit reached. Wait before retrying.'],
  ['user_banned', 'This account is blocked.'],
  ['email_provider_disabled', 'Email sign-in is unavailable.'],
  ['unexpected_failure', 'The Auth service reported an internal failure.'],
]);

export function describeAuthFailure(error) {
  const status = Number.isInteger(error?.status) && error.status >= 100 && error.status <= 599
    ? error.status : undefined;
  const code = diagnoses.has(error?.code) ? error.code : undefined;
  const network = error?.name === 'AuthRetryableFetchError' || error?.name === 'TimeoutError' ||
    error?.name === 'AbortError' || error?.name === 'TypeError' || error?.status === 0;
  const explanation = status === 429
    ? 'Auth rate limit reached. Wait before retrying.'
    : code ? diagnoses.get(code)
      : network ? 'Auth request could not complete. Check connectivity or try again later.'
        : 'Supabase returned an unclassified authentication error.';
  const diagnostic = [status ? `HTTP ${status}` : 'no HTTP status', code ?? (network ? 'transport error' : 'no recognized code')];
  return `${explanation} (${diagnostic.join(', ')})`;
}

export function parseCredentials(payload) {
  try {
    const entries = JSON.parse(payload);
    if (!Array.isArray(entries) || entries.length !== 2) return null;
    const credentials = [];
    for (const entry of entries) {
      if (typeof entry?.email !== 'string' || typeof entry?.password !== 'string' ||
          !entry.email.trim() || !entry.password) return null;
      credentials.push({ email: entry.email.trim(), password: entry.password });
    }
    return credentials[0].email.toLowerCase() === credentials[1].email.toLowerCase() ? null : credentials;
  } catch {
    return null;
  }
}
