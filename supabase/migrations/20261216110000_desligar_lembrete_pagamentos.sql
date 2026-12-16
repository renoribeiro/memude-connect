-- Lembrete antigo de pagamento de comissão (payment-reminder-checker): nunca funcionou (coluna corretores.nome não existe)
-- e o controle de pagamentos é do MeMude Financeiro. Desligado a pedido do Ramon (16/12). A função continua existindo.
select cron.alter_job((select jobid from cron.job where jobname = 'memude-payment-reminders'), active := false);
