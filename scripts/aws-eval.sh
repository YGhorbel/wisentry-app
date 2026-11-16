#!/usr/bin/env bash
# Evals on AWS (full AWS, 2026-11-11). Run from the repo root on your PC, signed in with the AWS CLI (us-east-1).
#   scripts/aws-eval.sh push                 build the eval image (agents/, target eval) and push it to the private repo
#   scripts/aws-eval.sh run <eval> [args]    start one Fargate task: brief | streaks | insights | opportunities | report | onboarding | verifier | live | vis-judge | vis-run | monitor-theme
#   scripts/aws-eval.sh logs <task id>       follow that task's log (counts and rates only)
# Needs the WisentryEval stack (npx cdk deploy WisentryEval --exclusively, from infra/). Every `run` spends Bedrock tokens.
set -euo pipefail
REGION="${AWS_REGION:-us-east-1}"
STACK=WisentryEval
out() { aws cloudformation describe-stacks --region "$REGION" --stack-name "$STACK" --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text; }

cmd="${1:-}"; [ $# -gt 0 ] && shift
case "$cmd" in
  push)
    repo="$(out RepoUri)"
    aws ecr get-login-password --region "$REGION" | docker login --username AWS --password-stdin "${repo%%/*}"
    docker build --target eval --platform linux/amd64 -t "$repo:latest" agents
    docker push "$repo:latest"
    ;;
  run)
    [ $# -ge 1 ] || { echo "usage: scripts/aws-eval.sh run <eval> [args]" >&2; exit 2; }
    # Step Q: MODEL_* set in your shell are passed to the task (allow-list, bedrock/<id> only), so one run can try one model: MODEL_MID=bedrock/zai.glm-5 scripts/aws-eval.sh run brief --adjusted
    command_json="$(printf '%s\n' "$@" | node -e 'const a=require("fs").readFileSync(0,"utf8").split("\n").filter(Boolean);const ok=["MODEL_CHEAP","MODEL_MID","MODEL_STRONG","MODEL_JUDGE","MODEL_INSIGHT","MODEL_VERIFIER","MODEL_EVAL_JUDGE","MODEL_VIS_JUDGE"];const environment=[];for(const n of ok){const v=(process.env[n]||"").trim();if(!v)continue;if(!/^bedrock\/[A-Za-z0-9._:-]+$/.test(v)){console.error(n+" must be bedrock/<model id>");process.exit(2)}environment.push({name:n,value:v})}process.stdout.write(JSON.stringify({containerOverrides:[{name:"eval",command:a,environment}]}))')"
    task="$(aws ecs run-task --region "$REGION" --cluster "$(out ClusterName)" --task-definition "$(out TaskFamily)" --launch-type FARGATE \
      --network-configuration "awsvpcConfiguration={subnets=[$(out SubnetIds)],securityGroups=[$(out SecurityGroupId)],assignPublicIp=ENABLED}" \
      --overrides "$command_json" --query 'tasks[0].taskArn' --output text)"
    id="${task##*/}"
    echo "started task $id ($*)"
    echo "follow:  scripts/aws-eval.sh logs $id"
    echo "results: aws s3 ls s3://$(out BucketName)/runs/ --region $REGION"
    ;;
  logs)
    [ $# -eq 1 ] || { echo "usage: scripts/aws-eval.sh logs <task id>" >&2; exit 2; }
    aws logs tail "$(out LogGroupName)" --region "$REGION" --follow --log-stream-names "eval/eval/$1"
    ;;
  *)
    sed -n '2,6p' "$0"; exit 2 ;;
esac
