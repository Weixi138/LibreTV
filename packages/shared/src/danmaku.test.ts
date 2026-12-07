import { describe, expect, it } from 'vitest';
import { pickEpisodeByTitle } from './danmaku';

describe('pickEpisodeByTitle', () => {
  it('按集数精准匹配常见集标题格式', () => {
    const episodes = [
      { episodeTitle: '第01集' },
      { episodeTitle: 'EP02' },
      { episodeTitle: '03' },
      { episodeTitle: '[04]' },
      { episodeTitle: '第10集' },
    ];

    expect(pickEpisodeByTitle(episodes, 1)?.episodeTitle).toBe('第01集');
    expect(pickEpisodeByTitle(episodes, 2)?.episodeTitle).toBe('EP02');
    expect(pickEpisodeByTitle(episodes, 3)?.episodeTitle).toBe('03');
    expect(pickEpisodeByTitle(episodes, 4)?.episodeTitle).toBe('[04]');
    expect(pickEpisodeByTitle(episodes, 10)?.episodeTitle).toBe('第10集');
  });

  it('第 1 集不会误匹配第 10 集', () => {
    const episodes = [{ episodeTitle: '第10集' }, { episodeTitle: '第01集' }];
    expect(pickEpisodeByTitle(episodes, 1)?.episodeTitle).toBe('第01集');
  });
});
