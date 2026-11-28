export class AiRequestError extends Error {}

export function providerHttpMessage(provider: string, status: number): string {
  if (status === 401 || status === 403)
    return `${provider} từ chối khóa. Hãy kiểm tra quyền truy cập của khóa ${provider}.`;
  if (status === 402)
    return `${provider} yêu cầu thanh toán. Hãy kiểm tra hạn mức tài khoản ${provider}.`;
  if (status === 429) return `${provider} đã đạt giới hạn yêu cầu. Hãy thử lại sau.`;
  if (status === 0) return `Không kết nối được với ${provider}. Hãy kiểm tra mạng.`;
  return `${provider} chưa thể xử lý yêu cầu. Hãy thử lại sau.`;
}
