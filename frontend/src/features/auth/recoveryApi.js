import { apiRequest } from '../../lib/apiClient.js';

const post = (path, body = {}) => apiRequest(path, { method: 'POST', body });

export const requestPasswordReset = (email) => post('/auth/password/forgot', { email });
export const resetPassword = (token, password) => post('/auth/password/reset', { token, password });
export const verifyEmail = (token) => post('/auth/email/verify', { token });
export const confirmAlertAddress = (token) => post('/email-address/confirm', { token });
export const getEmailStatus = (signal) => apiRequest('/auth/email', { signal });
export const resendVerification = () => post('/auth/email/resend');
