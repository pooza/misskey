/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// フォーク独自 (pooza/misskey#462): defaultTag.append でデフォルトタグを書き足す条件

import { describe, expect, test } from 'vitest';
import { appendDefaultTag } from '@/misc/default-tag.js';

describe('appendDefaultTag', () => {
	test('本文の末尾にタグを書き足す', () => {
		expect(appendDefaultTag('hi', 'testtag')).toBe('hi\n\n#testtag');
	});

	test('本文の無い投稿 (純粋なリノート・ファイルだけ・投票だけ) には足さない', () => {
		expect(appendDefaultTag(null, 'testtag')).toBeNull();
	});

	test('空白だけの本文にも足さない', () => {
		expect(appendDefaultTag(' \n', 'testtag')).toBe(' \n');
	});

	test('付け足し済みなら足さない', () => {
		expect(appendDefaultTag('hi #testtag', 'testtag')).toBe('hi #testtag');
	});

	test('大文字小文字・全角半角の違いは付け足し済みとみなす', () => {
		expect(appendDefaultTag('hi #TestTag', 'testtag')).toBe('hi #TestTag');
		expect(appendDefaultTag('hi #ｔｅｓｔｔａｇ', 'testtag')).toBe('hi #ｔｅｓｔｔａｇ');
	});

	test('前方一致するだけの別のタグは付け足し済みとみなさない', () => {
		expect(appendDefaultTag('hi #testtagfoo', 'testtag')).toBe('hi #testtagfoo\n\n#testtag');
	});

	test('タグではない文字列の一致は付け足し済みとみなさない', () => {
		expect(appendDefaultTag('see https://example.com/#testtag', 'testtag')).toBe('see https://example.com/#testtag\n\n#testtag');
	});
});
