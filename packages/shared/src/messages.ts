import { z } from 'zod';

// Default messages for everyone who imports this package. Zod answers in English by default, and
// its Vietnamese locale is written for developers ("mong đợi string, nhận được undefined").
// A message written in a schema still wins over these.
z.config({
  customError: (issue) => {
    switch (issue.code) {
      case 'invalid_type':
        if (issue.expected === 'object') return 'Dữ liệu gửi lên không đúng định dạng.';
        return issue.input === undefined ? 'Vui lòng nhập thông tin này.' : 'Giá trị không hợp lệ.';
      case 'invalid_value':
        return 'Lựa chọn không hợp lệ.';
      case 'too_small':
        return 'Giá trị quá nhỏ hoặc quá ngắn.';
      case 'too_big':
        return 'Giá trị quá lớn hoặc quá dài.';
      default:
        return 'Giá trị không hợp lệ.';
    }
  },
});
