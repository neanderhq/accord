// Where the app reads its pictures, as SQL. Each address changes with its picture, so a browser may keep it.

/** Where a company's logo is read, from its settings `s`. Empty without one. */
export const logoAddress="CASE WHEN s.logo IS NOT NULL THEN '/api/logo/'||s.logo_id||'?v='||left(md5(s.logo),12) END";

/** Everyone in the company who has a picture, also those who left. */
export const peoplePictures=`(SELECT coalesce(jsonb_object_agg(i.user_id,'/api/pictures/'||i.id||'?v='||floor(extract(epoch FROM i.updated_at)*1000)::bigint),'{}'::jsonb)
  FROM user_pictures i JOIN memberships m ON m.user_id=i.user_id WHERE m.company_id=$1)`;
