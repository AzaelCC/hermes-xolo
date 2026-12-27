import { expect, it } from 'vitest'
import { plainText } from './plain-text'

it('keeps the words of a reply and drops the Markdown around them', () => {
  expect(plainText([
    '## Result',
    '',
    '> Both sizes **upload**, `50 MB` is _slow_.',
    '',
    '- [x] see [the log](https://example.com/log)',
    '',
    '| Size | Median |',
    '|---|---:|',
    '| 10 MB | 1.9 s |',
    '',
    '```sh',
    '# run upload_file.sh',
    '```'
  ].join('\n'))).toBe([
    'Result', '', 'Both sizes upload, 50 MB is slow.', '', 'see the log', '', 'Size, Median', '10 MB, 1.9 s', '',
    '# run upload_file.sh'
  ].join('\n'))
})

it('leaves underscores inside names and lone stars alone', () => {
  expect(plainText('Set max_upload_size to 2 * 50.')).toBe('Set max_upload_size to 2 * 50.')
})
