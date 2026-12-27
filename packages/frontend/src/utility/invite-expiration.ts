/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/** 管理画面で作る招待コードの既定の有効期限 (1 週間後, #470) */
export function getDefaultInviteExpiration(): Date {
	return new Date(Date.now() + 1000 * 60 * 60 * 24 * 7);
}
