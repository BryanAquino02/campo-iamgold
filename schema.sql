create table if not exists registros (
  id text primary key,
  tabla text not null,
  datos jsonb not null,
  hora_servidor timestamptz default now()
);
