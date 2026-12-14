import { describe, it, expect, vi } from 'vitest';
import { Response } from 'express';
import { sendSuccess, sendError } from './response.util';

function createMockResponse() {
  const json = vi.fn().mockImplementation(function (this: any, body: any) {
    return { statusCode: this._statusCode, body };
  });
  const res: any = {
    _statusCode: 200,
    status: vi.fn().mockImplementation(function (this: any, code: number) {
      this._statusCode = code;
      return this;
    }),
    json,
  };
  return {
    res: res as Response,
    statusSpy: res.status as ReturnType<typeof vi.fn>,
    jsonSpy: json as ReturnType<typeof vi.fn>,
  };
}

describe('response.util', () => {
  it('sendSuccess returns status 200 and default message when optional args omitted', () => {
    const { res, statusSpy, jsonSpy } = createMockResponse();

    sendSuccess(res, { id: 'item-1' });

    expect(statusSpy).toHaveBeenCalledWith(201);
    expect(jsonSpy).toHaveBeenCalledWith({
      success: true,
      message: 'Thao tác thành công',
      data: { id: 'item-1' },
      meta: undefined,
    });
  });

  it('sendSuccess supports custom status code, message, and pagination meta', () => {
    const { res, statusSpy, jsonSpy } = createMockResponse();
    const meta = { total: 42, page: 2, limit: 10, totalPages: 5 };

    sendSuccess(res, ['a', 'b'], 'Tạo mới thành công', 201, meta);

    expect(statusSpy).toHaveBeenCalledWith(201);
    expect(jsonSpy).toHaveBeenCalledWith({
      success: true,
      message: 'Tạo mới thành công',
      data: ['a', 'b'],
      meta,
    });
  });

  it('sendSuccess preserves falsy data payloads such as 0 or empty array', () => {
    const { res, jsonSpy } = createMockResponse();

    sendSuccess(res, 0);

    expect(jsonSpy).toHaveBeenCalledWith({
      success: true,
      message: 'Thao tác thành công',
      data: 0,
      meta: undefined,
    });
  });

  it('sendError returns status 400 and default Vietnamese message when omitted', () => {
    const { res, statusSpy, jsonSpy } = createMockResponse();

    sendError(res);

    expect(statusSpy).toHaveBeenCalledWith(400);
    expect(jsonSpy).toHaveBeenCalledWith({
      success: false,
      message: 'Đã có lỗi xảy ra',
      error: undefined,
    });
  });

  it('sendError includes custom status code, message, and error details', () => {
    const { res, statusSpy, jsonSpy } = createMockResponse();
    const details = { code: 'P1001', field: 'maHH' };

    sendError(res, 'Không tìm thấy hàng hóa', 404, details);

    expect(statusSpy).toHaveBeenCalledWith(404);
    expect(jsonSpy).toHaveBeenCalledWith({
      success: false,
      message: 'Không tìm thấy hàng hóa',
      error: details,
    });
  });

  it('sendError omits error field as undefined when error argument is falsy', () => {
    const { res, statusSpy, jsonSpy } = createMockResponse();

    sendError(res, 'Lỗi xác thực', 401, null);

    expect(statusSpy).toHaveBeenCalledWith(401);
    expect(jsonSpy).toHaveBeenCalledWith({
      success: false,
      message: 'Lỗi xác thực',
      error: undefined,
    });
  });
});
