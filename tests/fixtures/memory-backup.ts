import type { Project } from '../../shared/types';

export function crlfMemoryProject(): Project {
  return {
    name: 'Large CRLF memory project',
    board: 'tangnano20k',
    top: 'top',
    files: [
      { name: 'top.v', content: 'module top(input a, output y); assign y=~a; endmodule' },
      ...Array.from({ length: 4 }, (_, index) => ({
        name: `rom${index}.mem`,
        content: '0\r\n'.repeat(163_840),
      })),
    ],
  };
}
