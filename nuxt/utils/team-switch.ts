export async function switchTeamContext<T extends { team_id: string }>(
  teamId: string,
  request: (teamId: string) => Promise<T>,
  invalidate: () => void,
  select: (teamId: string, result: T) => void,
): Promise<void> {
  const result = await request(teamId)
  if (result.team_id !== teamId) throw new Error('Team switch response mismatch')
  invalidate()
  select(teamId, result)
}
