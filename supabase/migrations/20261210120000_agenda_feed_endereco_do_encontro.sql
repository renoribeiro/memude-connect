-- Agenda assinada (agenda-ics): o "Onde" do evento usa o endereço do encontro, como as mensagens e os
-- convites por e-mail: "Local" com número já é o endereço (ex.: decorado em outra rua, caso Lara 10/12).
do $do$
declare src text;
begin
  src := pg_get_functiondef('public.agenda_feed(text)'::regprocedure);
  if position('local_encontro' in src) = 0 then
    src := replace(src,
      $a$'local', coalesce(nullif(v.meeting_address, ''), nullif(v.local_nome, ''), e.nome),$a$,
      $a$'local', case when btrim(coalesce(v.local_nome, '')) ~ '\d' then btrim(v.local_nome) /* local_encontro */
        else coalesce(nullif(v.meeting_address, ''), nullif(v.local_nome, ''), e.nome) end,$a$);
    if position('local_encontro' in src) = 0 then raise exception 'agenda_feed: trecho não encontrado'; end if;
    execute src;
  end if;
end $do$;
